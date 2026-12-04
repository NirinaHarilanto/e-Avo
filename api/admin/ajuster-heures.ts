import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { heuresConsommeesDansVague } from '../_lib/finDeForfait.js'
import type { Database } from '../../src/types/database.types.js'

type EcritureHeures = Database['public']['Tables']['hour_ledger']['Insert']

export const config = { runtime: 'edge' }

interface Corps {
  studentId?: string
  /* Le NOUVEAU TOTAL d'heures suivies, pas l'écart — c'est le chiffre que l'admin lit sur la
     fiche (« 10h / 15h »), celui qu'il corrige. Choix du client, 2026-11-04. L'écart se calcule
     ici, à partir du compteur réel relu en base au moment de l'écriture. */
  heuresApres?: number
  justification?: string
  /* Répercuter la correction sur les heures enseignées du professeur ? Le professeur est
     DÉSIGNÉ par l'admin, jamais deviné : un élève peut en avoir plusieurs (0138). */
  teacherId?: string | null
}

/**
 * Corrige à la main le compteur d'heures suivies d'un élève — demande client du 2026-11-05.
 *
 * Rien n'est jamais réécrit : la correction ajoute UNE écriture de plus au grand livre (0159),
 * positive ou négative, et, si l'admin le demande, une seconde pour le professeur. C'est ce qui
 * protège une fiche de paie déjà émise — elle n'est pas touchée, la correction se présente
 * simplement comme une ligne de plus dans les heures à régler — et ce qui permet de tout relire
 * après coup dans `ajustements_heures`.
 *
 * Une route serveur et non une écriture directe : `hour_ledger` n'a QUE des policies de lecture
 * (0011), rien ne s'y écrit depuis le navigateur, par construction.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId, profileId } = await requireAdmin(request)
    const corps = (await request.json()) as Corps

    const studentId = corps.studentId?.trim()
    const justification = corps.justification?.trim()
    const heuresApres = Number(corps.heuresApres)
    const teacherId = corps.teacherId?.trim() || null

    if (!studentId) {
      return Response.json({ error: 'Élève manquant.' }, { status: 400 })
    }
    if (!justification) {
      return Response.json({ error: 'La justification est obligatoire.' }, { status: 400 })
    }
    if (!Number.isFinite(heuresApres) || heuresApres < 0) {
      return Response.json({ error: 'Indiquez un nombre d’heures suivies positif ou nul.' }, { status: 400 })
    }

    const { data: eleve } = await serviceClient
      .from('profiles')
      .select('id, prenom, nom, etablissement_id, role')
      .eq('id', studentId)
      .eq('etablissement_id', etablissementId)
      .maybeSingle()
    if (!eleve || eleve.role !== 'etudiant') {
      return Response.json({ error: 'Élève introuvable dans votre établissement.' }, { status: 404 })
    }

    /* Le compteur est relu MAINTENANT, et non repris de ce que l'écran affichait : entre
       l'ouverture du pop-up et sa validation, une séance a pu être clôturée. Sans cette
       relecture, la correction partirait d'un total périmé et réintroduirait l'écart qu'elle
       prétend corriger. */
    /* DANS LA PORTÉE QUE L'ADMIN A SOUS LES YEUX. Un élève collectif affecté à une classe ne lit
       ni le compteur global ni le cumul de ses forfaits : il se mesure dans sa classe (0146), et
       c'est ce chiffre-là que porte la tuile « Heures suivies » sur laquelle l'admin clique
       « Modifier ». Prendre le compteur global ici aurait calculé l'écart entre deux chiffres
       sans rapport : une élève à 4 h dans sa classe et 32 h sur tout son dossier, corrigée à
       6 h, se serait vu retirer 26 h.
       Sans classe — individuel, DUO, ou vague ancienne sans classes — la fiche affiche bien le
       compteur global : c'est alors lui qu'il faut lire, et la correction s'y applique. */
    const { data: inscription } = await serviceClient
      .from('cohort_enrollments')
      .select('cohort_id, cohort_class_id')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const cohortClassId = inscription?.cohort_class_id ?? null

    let heuresAvant: number
    if (cohortClassId && inscription?.cohort_id) {
      heuresAvant = await heuresConsommeesDansVague(serviceClient, studentId, inscription.cohort_id, cohortClassId)
    } else {
      const { data: resume } = await serviceClient
        .from('student_hours_summary')
        .select('heures_consommees')
        .eq('student_id', studentId)
        .maybeSingle()
      heuresAvant = Number(resume?.heures_consommees ?? 0)
    }

    /* Arrondi au centième : les heures se saisissent en quarts d'heure (0,25) et la soustraction
       de deux décimaux binaires donne sinon 0,30000000000000004. */
    const ecart = Math.round((heuresApres - heuresAvant) * 100) / 100
    if (ecart === 0) {
      return Response.json(
        { error: `Le compteur vaut déjà ${heuresAvant} h : il n’y a rien à corriger.` },
        { status: 400 },
      )
    }

    /* Le programme du forfait courant décide du taux applicable (0126/0127) : `type_facturation`
       est obligatoire à l'insertion depuis 0127, et le déduire au hasard sous-paierait une
       séance collective. Repli sur « individuel » pour un élève sans forfait — le cas d'un
       compteur corrigé avant toute souscription. */
    const { data: forfait } = await serviceClient
      .from('packages')
      .select('type_programme')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const typeFacturation = forfait?.type_programme ?? 'individuel'

    let professeur: { id: string; prenom: string | null; nom: string | null } | null = null
    if (teacherId) {
      const { data } = await serviceClient
        .from('profiles')
        .select('id, prenom, nom, role, etablissement_id')
        .eq('id', teacherId)
        .eq('etablissement_id', etablissementId)
        .maybeSingle()
      if (!data || data.role !== 'professeur') {
        return Response.json({ error: 'Professeur introuvable dans votre établissement.' }, { status: 404 })
      }
      professeur = data
    }

    const { data: ajustement, error: erreurAjustement } = await serviceClient
      .from('ajustements_heures')
      .insert({
        etablissement_id: etablissementId,
        student_id: studentId,
        teacher_id: professeur?.id ?? null,
        heures_avant: heuresAvant,
        heures_apres: heuresApres,
        justification,
        ajuste_par: profileId,
      })
      .select('id')
      .single()

    if (erreurAjustement || !ajustement) {
      return Response.json({ error: erreurAjustement?.message ?? 'Enregistrement impossible.' }, { status: 500 })
    }

    /* Une écriture pour l'élève, et une pour le professeur si l'admin l'a demandé — les deux
       rattachées au MÊME ajustement, pour que l'historique montre un geste et non deux. */
    const ecritures: EcritureHeures[] = [
      {
        etablissement_id: etablissementId,
        ajustement_id: ajustement.id,
        student_id: studentId,
        /* La classe à laquelle cette correction se rapporte (0177). Sans elle, l'écriture n'a ni
           séance ni forfait derrière elle — la contrainte `hour_ledger_une_seule_source`
           l'interdit — et la portée classe de 0146 ne sait la rattacher à rien : le compteur
           corrigé restait celui d'avant sur la fiche, dans l'espace de l'élève et dans celui de
           son professeur. */
        cohort_class_id: cohortClassId,
        type_ecriture: 'debit_etudiant',
        heures: ecart,
        type_facturation: typeFacturation,
      },
    ]
    if (professeur) {
      ecritures.push({
        etablissement_id: etablissementId,
        ajustement_id: ajustement.id,
        teacher_id: professeur.id,
        type_ecriture: 'credit_professeur',
        heures: ecart,
        type_facturation: typeFacturation,
      })
    }

    const { error: erreurLedger } = await serviceClient.from('hour_ledger').insert(ecritures)
    if (erreurLedger) {
      /* L'historique sans son écriture mentirait : on retire la ligne qu'on vient de poser
         plutôt que de laisser une correction qui n'a rien corrigé. */
      await serviceClient.from('ajustements_heures').delete().eq('id', ajustement.id)
      return Response.json({ error: erreurLedger.message }, { status: 500 })
    }

    return Response.json({
      ok: true,
      heuresAvant,
      heuresApres,
      ecart,
      professeurImpacte: professeur ? `${professeur.prenom ?? ''} ${professeur.nom ?? ''}`.trim() : null,
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json({ error: 'Erreur interne.' }, { status: 500 })
  }
}
