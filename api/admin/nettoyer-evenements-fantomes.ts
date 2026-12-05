import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { auditAgendas } from '../_lib/integriteAgendas.js'
import { supprimerEvenement } from '../_lib/google.js'

export const config = { runtime: 'edge' }

/**
 * RETIRE DES AGENDAS LES COURS FANTÔMES : les événements « HOC - … » encore à venir que plus
 * aucune ligne de la base ne réclame.
 *
 * D'où ils viennent : changer le professeur d'un élève se fait en SQL (`attribuer_professeur`,
 * 0055 ; `remplacer_professeur`, 0148), hors de portée de Google. L'événement reste donc dans
 * l'agenda du professeur précédent. Quand le réalignement en crée ensuite un chez le nouveau, il
 * ne tentait la suppression que sur le nouvel hôte et sur l'établissement — jamais sur le compte
 * qui le détenait réellement. L'ancien survivait, et plus rien ne le réclamait : invisible pour
 * HOC, bien visible pour le professeur. Mesuré le 2026-12-05 : 89 événements, dont 63 chez une
 * seule professeure jusqu'en mars 2027, pour une élève qu'elle n'avait plus.
 *
 * `realigner-visios.ts` ne retrouvera jamais ces événements-là : il part des séances, et aucune
 * séance ne les désigne plus. D'où cette route.
 *
 * TROIS GARDES, parce qu'on supprime dans l'agenda personnel de quelqu'un :
 *  1. la liste n'est JAMAIS celle que le navigateur envoie — elle est recalculée ici, par le même
 *     audit que le diagnostic, juste avant de supprimer ;
 *  2. seuls les événements À VENIR sont touchés : l'historique d'un professeur lui appartient, et
 *     un cours passé reste dans son agenda même quand HOC ne le réclame plus ;
 *  3. seuls les titres commençant par le sigle de l'établissement, c'est-à-dire ceux que HOC
 *     écrit lui-même (voir `titreEvenementCours`).
 *
 * Une suppression qui échoue est rapportée, jamais retentée en boucle : le quota d'écriture
 * Calendar est journalier et par compte, l'épuiser bloquerait aussi la création des vrais cours.
 */

/* Budget de l'exécution : une suppression coûte un aller-retour Google. L'écran relance la route
   tant qu'elle annonce des fantômes restants, comme pour le réalignement — plutôt qu'un appel
   unique qui expirerait au milieu du travail, sans dire où il en était. */
const BUDGET_MS = 14_000
const JOURS_A_VENIR = 365

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId } = await requireAdmin(request)
    const depart = Date.now()

    /* La fenêtre des AGENDAS part de MAINTENANT, et non du passé proche comme le diagnostic : ici
       on écrit, et la garde « à venir » doit être portée par la lecture elle-même autant que par
       le filtre. Aucun événement passé n'est donc même inventorié. */
    const debut = new Date(depart)
    const fin = new Date(depart + JOURS_A_VENIR * 86_400_000)

    /* EN BASE, ON CHARGE BEAUCOUP PLUS LARGE. Un événement n'est fantôme que si aucune ligne
       chargée ne le réclame : une séance hors fenêtre ne réclame rien, et son événement serait
       supprimé à tort. Le cas se produit dès qu'un déplacement de séance a échoué côté Google —
       la séance est à sa nouvelle date, l'événement resté à l'ancienne, et les deux peuvent
       tomber de part et d'autre de la borne. Lire large ne coûte que des lignes de base ; se
       tromper coûte un cours effacé dans l'agenda d'un professeur. */
    const bornesBase = {
      debut: new Date(depart - 2 * JOURS_A_VENIR * 86_400_000),
      fin: new Date(depart + 2 * JOURS_A_VENIR * 86_400_000),
    }

    const audit = await auditAgendas(serviceClient, etablissementId, debut, fin, bornesBase)

    /* Un agenda illisible n'a pas été inventorié : ses événements passeraient tous pour réclamés
       par personne. Supprimer dans ces conditions effacerait de vrais cours chez les autres — on
       s'arrête et on le dit. */
    if (!audit.tousLisibles) {
      const illisibles = audit.comptes.filter((c) => !c.lisible)
      return Response.json(
        {
          error:
            illisibles.length === 1
              ? `L’agenda de ${illisibles[0].proprietaire} n’a pas pu être lu : ${illisibles[0].erreur ?? 'raison inconnue'}. Rien n’a été supprimé.`
              : `${illisibles.length} agendas n’ont pas pu être lus. Rien n’a été supprimé.`,
          comptes: audit.comptes,
        },
        { status: 409 },
      )
    }

    const fantomes = audit.orphelins.filter((o) => o.aVenir)
    const supprimes: { eventId: string; compte: string; titre: string; debut: string }[] = []
    const echecs: { eventId: string; compte: string; raison: string }[] = []
    let restant = 0

    for (const fantome of fantomes) {
      if (Date.now() - depart > BUDGET_MS) {
        restant += 1
        continue
      }
      const hote = audit.hotesParEmail.get(fantome.compte)
      if (!hote) {
        echecs.push({ eventId: fantome.eventId, compte: fantome.compte, raison: 'Agenda non connecté.' })
        continue
      }
      try {
        await supprimerEvenement(hote, fantome.eventId)
        supprimes.push({
          eventId: fantome.eventId,
          compte: fantome.compte,
          titre: fantome.titre,
          debut: fantome.debut,
        })
      } catch (erreur) {
        echecs.push({
          eventId: fantome.eventId,
          compte: fantome.compte,
          raison: erreur instanceof Error ? erreur.message : 'Suppression refusée par Google.',
        })
      }
    }

    return Response.json({
      ok: true,
      fantomes: fantomes.length,
      supprimes,
      echecs,
      restant,
      /* Par professeur, parce que c'est ainsi que le client en parle : « une professeure a perdu
         des évènements ». Un total seul ne dirait pas chez qui le ménage a été fait. */
      parCompte: Object.entries(
        supprimes.reduce<Record<string, number>>((acc, s) => {
          acc[s.compte] = (acc[s.compte] ?? 0) + 1
          return acc
        }, {}),
      ).map(([compte, nombre]) => ({ compte, nombre })),
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json(
      { error: error instanceof Error ? error.message : 'Nettoyage impossible.' },
      { status: 500 },
    )
  }
}
