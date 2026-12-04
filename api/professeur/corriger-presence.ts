import { requireTeacherOrAdmin, TeacherAuthError } from '../_lib/teacherAuth.js'
import { notifierParticipantsSeance } from '../_lib/notifications.js'
import { replierBinomesDuo, estBinomeDuo } from '../_lib/duo.js'
import type { TypeFacturationLedger } from '../../src/types/database.types.js'

export const config = { runtime: 'edge' }

interface Presence {
  studentId: string
  present: boolean
}

interface Corps {
  sessionId?: string
  presences?: Presence[]
  justificatif?: string
}

/**
 * Reprend l'émargement d'une séance DÉJÀ CLÔTURÉE — demande client du 2026-12-04 : « leur présence
 * soit modifiable par le professeur concerné et l'admin même si la séance est clôturée. Si la
 * modification survient après la clôture, il faudrait que les modifications soient prises en
 * compte dans toute l'application HOC ».
 *
 * CORRIGER LA PRÉSENCE NE SUFFIT PAS : hors cours collectif, c'est elle qui décide du débit d'une
 * heure sur le forfait de l'élève (0011, 0085). Une case décochée après coup doit donc aussi
 * retirer l'heure, et une case recochée la remettre — sinon la fiche afficherait « absent » à
 * côté d'un forfait entamé, et le client aurait raison de dire que la modification n'est pas
 * « prise en compte dans toute l'application ».
 *
 * LA RÈGLE DU DÉBIT EST CELLE DE LA CLÔTURE, RELUE ICI, JAMAIS RÉINVENTÉE :
 *   — séance de vague (`cohort_id`) : tous les inscrits sont débités, présents ou non. Le
 *     programme collectif avance au rythme du groupe (demande du 2026-09-23) — corriger une
 *     présence y change l'assiduité affichée, jamais les heures ;
 *   — séance clôturée sur « comptabiliser l'heure malgré l'absence » (0085) : même chose, la
 *     décision a été prise une fois, justificatif à l'appui, et une correction d'émargement ne la
 *     révoque pas. C'est `session_modifications` qui la porte, d'où sa relecture ci-dessous ;
 *   — partout ailleurs : seul le présent est débité.
 * Puis le repli des binômes DUO, qui partagent UN forfait (0054).
 *
 * LES ÉCRITURES SONT RÉCONCILIÉES, NON EMPILÉES. Une correction d'heures saisie à la main
 * (api/admin/ajuster-heures.ts) ajoute, elle, une écriture de plus : elle corrige un COMPTEUR
 * sans toucher à ce qui l'a produit. Ici c'est l'inverse — on corrige la CAUSE, et le grand livre
 * doit simplement dire la vérité de cette séance : une ligne de débit par élève qui la doit, pas
 * une de plus. Empiler un débit positif puis un négatif pour la même séance ferait compter deux
 * lignes là où il n'y a qu'une heure de cours, et toute lecture par séance (relevé du professeur,
 * détail d'un forfait) en hériterait.
 *
 * LE CRÉDIT DU PROFESSEUR N'EST JAMAIS TOUCHÉ : il a donné son cours, l'heure lui est due quelle
 * que soit l'assiduité de ses élèves — c'est déjà la règle à la clôture, et une fiche de paie
 * déjà émise ne doit évidemment pas bouger.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, profileId, etablissementId, roles } = await requireTeacherOrAdmin(request)
    const body = (await request.json()) as Corps

    if (!body.sessionId || !body.presences?.length) {
      return Response.json({ error: 'Champs requis manquants.' }, { status: 400 })
    }

    const { data: session } = await serviceClient.from('sessions').select('*').eq('id', body.sessionId).maybeSingle()
    if (!session || session.etablissement_id !== etablissementId) {
      return Response.json({ error: 'Séance introuvable.' }, { status: 404 })
    }

    const estAdmin = roles.includes('admin_etablissement')
    /* Le professeur DE CETTE SÉANCE, pas n'importe quel professeur : depuis 0138, un élève peut
       en avoir plusieurs, et celui de l'autre séance n'a rien à corriger ici. Même garde que la
       clôture, et que api/professeur/modifier-seance.ts. */
    if (!estAdmin && session.teacher_id !== profileId) {
      return Response.json({ error: 'Cette séance n’est pas la vôtre.' }, { status: 403 })
    }
    /* Une séance encore planifiée se clôture, elle ne se corrige pas : l'émargement y est saisi
       par le formulaire de clôture, qui pose en plus la question de l'absence (0085). Une séance
       annulée ou reportée n'a, elle, aucune heure ni aucune présence à corriger. */
    if (session.statut !== 'terminee') {
      return Response.json(
        { error: 'Seule une séance terminée peut voir son émargement repris. Clôturez-la d’abord.' },
        { status: 409 },
      )
    }

    const { data: inscriptions } = await serviceClient
      .from('session_enrollments')
      .select('id, student_id, present')
      .eq('session_id', session.id)
    if (!inscriptions?.length) {
      return Response.json({ error: 'Aucun élève n’est inscrit à cette séance.' }, { status: 409 })
    }

    /* Les identifiants viennent d'un navigateur : on ne garde que ceux qui sont RÉELLEMENT
       inscrits à cette séance, sans quoi la requête pourrait prétendre émarger n'importe qui. */
    const inscritsParId = new Map(inscriptions.map((i) => [i.student_id, i]))
    const demandes = body.presences.filter((p) => inscritsParId.has(p.studentId))
    if (!demandes.length) {
      return Response.json({ error: 'Aucun des élèves indiqués n’est inscrit à cette séance.' }, { status: 400 })
    }

    const changements = demandes.filter((p) => (inscritsParId.get(p.studentId)!.present ?? true) !== p.present)
    if (!changements.length) {
      return Response.json({ error: 'L’émargement est déjà celui-là : il n’y a rien à corriger.' }, { status: 400 })
    }

    const ecritures = await Promise.all(
      changements.map((p) =>
        serviceClient
          .from('session_enrollments')
          .update({ present: p.present })
          .eq('session_id', session.id)
          .eq('student_id', p.studentId),
      ),
    )
    const echec = ecritures.find((e) => e.error)
    if (echec?.error) {
      return Response.json({ error: echec.error.message }, { status: 500 })
    }

    /* L'émargement tel qu'il est MAINTENANT, inscrits non touchés compris. */
    const presenceFinale = new Map(inscriptions.map((i) => [i.student_id, i.present ?? true]))
    for (const p of changements) presenceFinale.set(p.studentId, p.present)

    /* La décision prise à la clôture en présence d'un absent (0085), relue plutôt que redemandée :
       « comptabiliser » a débité tout le monde, justificatif à l'appui. */
    const { data: decisions } = await serviceClient
      .from('session_modifications')
      .select('type_modification')
      .eq('session_id', session.id)
      .eq('type_modification', 'absence_comptabilisee')
      .limit(1)
    const absenceComptabilisee = (decisions ?? []).length > 0

    const tousInscrits = inscriptions.map((i) => i.student_id)
    const debitesBruts =
      session.cohort_id || absenceComptabilisee
        ? tousInscrits
        : tousInscrits.filter((id) => presenceFinale.get(id))
    const debitesAttendus = new Set(await replierBinomesDuo(serviceClient, debitesBruts))

    const { data: lignes } = await serviceClient
      .from('hour_ledger')
      .select('id, student_id, heures')
      .eq('session_id', session.id)
      .eq('type_ecriture', 'debit_etudiant')
    const dejaDebites = new Map((lignes ?? []).filter((l) => l.student_id).map((l) => [l.student_id as string, l]))

    const aRetirer = [...dejaDebites.entries()].filter(([id]) => !debitesAttendus.has(id)).map(([, l]) => l.id)
    const aAjouter = [...debitesAttendus].filter((id) => !dejaDebites.has(id))

    let heuresRetirees = 0
    if (aRetirer.length > 0) {
      heuresRetirees = [...dejaDebites.values()].filter((l) => aRetirer.includes(l.id)).reduce((t, l) => t + Number(l.heures), 0)
      const { error } = await serviceClient.from('hour_ledger').delete().in('id', aRetirer)
      if (error) {
        return Response.json({ error: error.message }, { status: 500 })
      }
    }

    let heuresAjoutees = 0
    if (aAjouter.length > 0) {
      /* L'heure vaut la DURÉE DE LA SÉANCE, comme à la clôture — jamais celle d'une autre ligne,
         qui pourrait venir d'un dossier repris. Et le type facturé se redéduit par la même règle
         qu'elle (0126/0127) : sans lui, l'insertion est refusée par la base, et le déduire au
         hasard sous-paierait une séance collective. */
      const heures = session.duree_minutes / 60
      const typeFacturation: TypeFacturationLedger =
        session.type === 'collectif' || session.cohort_id
          ? 'collectif'
          : (await estBinomeDuo(serviceClient, tousInscrits))
            ? 'duo'
            : 'individuel'
      const { error } = await serviceClient.from('hour_ledger').insert(
        aAjouter.map((studentId) => ({
          etablissement_id: etablissementId,
          session_id: session.id,
          student_id: studentId,
          type_ecriture: 'debit_etudiant' as const,
          heures,
          type_facturation: typeFacturation,
        })),
      )
      if (error) {
        return Response.json({ error: error.message }, { status: 500 })
      }
      heuresAjoutees = aAjouter.length * heures
    }

    /* Trace dans l'historique de la séance (0178), au même endroit que les reprogrammations et
       les décisions d'absence : le justificatif dit ce qui a changé, nom par nom. */
    const { data: profils } = await serviceClient
      .from('profiles')
      .select('id, prenom, nom')
      .in('id', changements.map((c) => c.studentId))
    const nomDe = new Map((profils ?? []).map((p) => [p.id, `${p.prenom ?? ''} ${p.nom ?? ''}`.trim() || 'Élève']))
    const resume = changements
      .map((c) => `${nomDe.get(c.studentId) ?? 'Élève'} : ${c.present ? 'présent(e)' : 'absent(e)'}`)
      .join(' ; ')
    const motif = body.justificatif?.trim()

    await serviceClient.from('session_modifications').insert({
      session_id: session.id,
      etablissement_id: etablissementId,
      modifie_par: profileId,
      modifie_par_est_admin: estAdmin,
      type_modification: 'presence_corrigee',
      ancien_debut: session.debut,
      ancienne_duree_minutes: session.duree_minutes,
      justificatif: motif ? `${resume}. Motif : ${motif}` : resume,
    })

    /* Prévenir seulement quand des HEURES ont bougé : une case corrigée sur une séance de vague
       ne change rien au forfait de personne, et une notification pour cela serait du bruit. Même
       principe qu'à la clôture, qui ne notifie qu'en présence d'un absent. */
    if (heuresRetirees > 0 || heuresAjoutees > 0) {
      /* Le même message part au professeur et aux élèves de la séance : il dit donc ce qui a
         changé SANS prétendre savoir dans quel sens pour chacun — une séance peut avoir vu un
         élève passer absent et un autre présent. Le détail nominatif reste dans l'historique de
         la séance ; le compteur de chacun, dans son espace, montre déjà son propre chiffre. */
      const message =
        heuresAjoutees > 0 && heuresRetirees > 0
          ? 'Le décompte des heures a été mis à jour en conséquence.'
          : heuresAjoutees > 0
            ? 'Une heure est désormais décomptée du forfait concerné.'
            : 'L’heure décomptée du forfait concerné a été rendue.'
      await notifierParticipantsSeance(serviceClient, {
        etablissementId,
        sessionId: session.id,
        teacherId: session.teacher_id,
        acteurId: profileId,
        type: 'presence_corrigee',
        titre: 'Émargement corrigé',
        message: `L’émargement de la séance du ${new Date(session.debut).toLocaleDateString('fr-FR')} a été repris. ${message}`,
      })
    }

    return Response.json({
      ok: true,
      corrigees: changements.length,
      heuresAjoutees,
      heuresRetirees,
      /* Vrai quand la présence ne commande pas les heures : l'écran le dit à l'avance, et la
         réponse le confirme. */
      heuresInchangees: heuresAjoutees === 0 && heuresRetirees === 0,
    })
  } catch (error) {
    if (error instanceof TeacherAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json({ error: 'Erreur interne.' }, { status: 500 })
  }
}
