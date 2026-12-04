import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'

export const config = { runtime: 'edge' }

interface Corps {
  studentId?: string
  /* Le nouveau volume total, en heures décimales — le DÉNOMINATEUR de la tuile « Heures
     suivies » (« 35h / 96h »). Jamais un écart : c'est le chiffre que l'admin lit à l'écran. */
  totalHeures?: number
}

/**
 * Modifie le VOLUME du forfait d'un élève — le second chiffre du bloc « Heures suivies », demande
 * client du 2026-12-04 : « il faudrait que toutes les informations du bloc heures suivies soient
 * modifiables depuis l'espace admin ». Le premier, les heures suivies, se corrige par
 * `ajuster-heures.ts`.
 *
 * DEUX CIBLES, PARCE QU'IL Y A DEUX CHIFFRES DIFFÉRENTS DERRIÈRE CE MÊME AFFICHAGE — c'est la
 * portée posée par 0146, celle que `mesurerParcoursAffiche` applique à l'écran :
 *
 *   — élève collectif affecté à une CLASSE : le volume affiché est celui de sa VAGUE
 *     (`cohorts.heures_forfait`), partagé par toute la promotion. Le modifier le modifie pour
 *     tous ses élèves — la réponse le dit, et le pop-up l'annonce avant de valider ;
 *   — individuel, DUO, ou vague ancienne sans classe : c'est le cumul des forfaits souscrits.
 *     On modifie alors le forfait COURANT, le dernier souscrit.
 *
 * UN FORFAIT DÉJÀ PAYÉ N'EST JAMAIS RÉÉCRIT (règle posée par 0057) : son reçu est figé, et
 * allonger le forfait le désaccorderait de ce que l'élève a sous les yeux. La route refuse, et
 * renvoie vers « Ajouter un forfait », qui crée la tranche suivante.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId } = await requireAdmin(request)
    const corps = (await request.json()) as Corps

    const studentId = corps.studentId?.trim()
    const totalHeures = Number(corps.totalHeures)

    if (!studentId) {
      return Response.json({ error: 'Élève manquant.' }, { status: 400 })
    }
    if (!Number.isFinite(totalHeures) || totalHeures <= 0) {
      return Response.json({ error: 'Indiquez un volume d’heures strictement positif.' }, { status: 400 })
    }
    /* Même pas de saisie que le formulaire de forfait : les heures se comptent au quart d'heure
       dans toute l'application, et un volume à 7 décimales rendrait toutes les sommes illisibles. */
    const volume = Math.round(totalHeures * 100) / 100

    const { data: eleve } = await serviceClient
      .from('profiles')
      .select('id, etablissement_id, role')
      .eq('id', studentId)
      .eq('etablissement_id', etablissementId)
      .maybeSingle()
    if (!eleve || eleve.role !== 'etudiant') {
      return Response.json({ error: 'Élève introuvable dans votre établissement.' }, { status: 404 })
    }

    const { data: inscription } = await serviceClient
      .from('cohort_enrollments')
      .select('cohort_id, cohort_class_id')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    /* Portée vague : la classe décide, comme à l'écran. Un élève inscrit à une vague sans classe
       (vagues d'avant 0146) lit son propre cumul de forfaits sur la fiche — c'est donc son
       forfait qu'il faut modifier, pas celui de la vague. */
    if (inscription?.cohort_class_id && inscription.cohort_id) {
      const { data: vague } = await serviceClient
        .from('cohorts')
        .select('id, nom, heures_forfait, etablissement_id')
        .eq('id', inscription.cohort_id)
        .eq('etablissement_id', etablissementId)
        .maybeSingle()
      if (!vague) {
        return Response.json({ error: 'Vague introuvable.' }, { status: 404 })
      }

      const { error } = await serviceClient.from('cohorts').update({ heures_forfait: volume }).eq('id', vague.id)
      if (error) {
        return Response.json({ error: error.message }, { status: 500 })
      }

      /* Combien d'élèves ce geste concerne — renvoyé pour que le message de confirmation soit
         exact plutôt que vague. Lecture après coup : elle n'est pas une condition de l'écriture. */
      const { count } = await serviceClient
        .from('cohort_enrollments')
        .select('student_id', { count: 'exact', head: true })
        .eq('cohort_id', vague.id)

      return Response.json({
        ok: true,
        portee: 'vague' as const,
        nomVague: vague.nom,
        ancien: vague.heures_forfait,
        nouveau: volume,
        elevesImpactes: count ?? null,
      })
    }

    /* Le forfait COURANT : le plus récent qui n'a pas été soldé (`clos_le`), celui que la fiche
       affiche (`forfaitCourant`, src/lib/heures.ts). PAS le dernier souscrit sans condition : un
       élève tout juste repassé du collectif à l'individuel (api/admin/changer-type-cours.ts)
       n'a alors QUE des forfaits collectifs clos — les prendre en compte écrirait un volume sur
       un programme qu'il a quitté, ou pire, le seul qu'on trouve serait un artefact sans rapport
       avec ce qu'il suit aujourd'hui (incident Larissa RAOELIMBOLOLONA, 2026-12-04 : 96h de
       forfait affichées, somme de trois classes collectives closes, pour une élève qui n'a
       encore aucun forfait individuel). */
    const { data: forfait } = await serviceClient
      .from('packages')
      .select('id, total_heures, type_programme')
      .eq('student_id', studentId)
      .eq('etablissement_id', etablissementId)
      .is('clos_le', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!forfait) {
      return Response.json(
        { error: 'Cet élève n’a aucun forfait actif : choisissez-lui un programme avant d’en fixer le volume.' },
        { status: 400 },
      )
    }

    /* « Payé » ne se déduit JAMAIS du seul statut : un paiement à zéro existe (frais collectifs
       sans prix, voir le rapprochement des paiements collectifs), et un paiement supprimé
       garde sa ligne. Statut « payé » OU versement déjà encaissé, montant réellement positif,
       ligne vivante. */
    const { data: paiements } = await serviceClient
      .from('student_payments')
      .select('id, statut, montant, montant_regle, supprime_le')
      .eq('package_id', forfait.id)
      .is('supprime_le', null)
    const regle = (paiements ?? []).find(
      (p) => Number(p.montant) > 0 && (p.statut === 'paye' || Number(p.montant_regle) > 0),
    )
    if (regle) {
      return Response.json(
        {
          error:
            'Ce forfait est déjà payé : son reçu est figé et le réécrire le rendrait faux. Utilisez ' +
            '« Ajouter un forfait » pour enregistrer la tranche suivante, qui s’additionnera à celle-ci.',
        },
        { status: 409 },
      )
    }

    const { error } = await serviceClient.from('packages').update({ total_heures: volume }).eq('id', forfait.id)
    if (error) {
      return Response.json({ error: error.message }, { status: 500 })
    }

    return Response.json({
      ok: true,
      portee: 'forfait' as const,
      ancien: forfait.total_heures,
      nouveau: volume,
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json({ error: 'Erreur interne.' }, { status: 500 })
  }
}
