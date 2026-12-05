import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { auditAgendas, type Anomalie } from '../_lib/integriteAgendas.js'

export const config = { runtime: 'edge' }

/**
 * Rend compte de l'état des agendas Google, SANS RIEN ÉCRIRE.
 *
 * Toute la comparaison vit dans `_lib/integriteAgendas.ts`, partagée avec la route de nettoyage :
 * cette route-ci n'ajoute que l'authentification, la fenêtre de dates et la mise en forme. Aucun
 * événement n'est créé, modifié ni supprimé, aucune ligne n'est réécrite.
 *
 * Deux réparations existent, toutes deux déclenchées à la main depuis le même écran, parce que
 * toutes deux sont visibles des professeurs et de leurs élèves :
 *  — « Réunions déjà planifiées » (`realigner-visios.ts`) recrée ce qui manque, déménage ce qui
 *    est chez l'ancien professeur, et renvoie les invitations ;
 *  — « Retirer les cours fantômes » (`nettoyer-evenements-fantomes.ts`) efface les doublons que
 *    plus rien ne réclame.
 *
 * FENÊTRE PAR DÉFAUT : trente jours en arrière, deux cent quarante en avant. Le passé proche donne
 * le contexte sans gonfler l'inventaire ; au-delà, régénérer un événement n'aurait aucun sens, le
 * cours a été donné.
 */

const JOURS_PASSES_PAR_DEFAUT = 30
const JOURS_A_VENIR_PAR_DEFAUT = 240
/* Les compteurs sont toujours exacts ; seules les listes détaillées sont tronquées, pour qu'une
   réponse reste lisible et transportable même si des centaines de réunions sont concernées. */
const MAX_DETAILS = 200

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId } = await requireAdmin(request)
    const url = new URL(request.url)

    const maintenant = Date.now()
    const debut = url.searchParams.get('debut')
      ? new Date(url.searchParams.get('debut') as string)
      : new Date(maintenant - JOURS_PASSES_PAR_DEFAUT * 86_400_000)
    const fin = url.searchParams.get('fin')
      ? new Date(url.searchParams.get('fin') as string)
      : new Date(maintenant + JOURS_A_VENIR_PAR_DEFAUT * 86_400_000)
    if (Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime()) || debut >= fin) {
      return Response.json({ error: 'Fenêtre de dates invalide.' }, { status: 400 })
    }

    const audit = await auditAgendas(serviceClient, etablissementId, debut, fin)
    const aVenir = (liste: Anomalie[]) => liste.filter((a) => a.aVenir)

    return Response.json({
      fenetre: audit.fenetre,
      comptes: audit.comptes,
      tousLisibles: audit.tousLisibles,
      resume: {
        verifies: audit.verifies,
        intacts: audit.verifies - audit.supprimes.length - audit.introuvables.length,
        supprimes: audit.supprimes.length,
        introuvables: audit.introuvables.length,
        chezUnAutreCompte: audit.chezUnAutreCompte.length,
        chezLAncienProfesseur: audit.chezLAncienProfesseur.length,
        sansEvenement: audit.sansEvenement.length,
        orphelins: audit.orphelins.length,
        /* LES DEUX SEULS CHIFFRES SUR LESQUELS UN BOUTON AGIT.
           `aReparer` : les réunions à venir dont l'événement manque ou a été effacé — ce que
           recrée « Réunions déjà planifiées ». `fantomes` : les cours en trop à venir, que
           « Retirer les cours fantômes » efface.

           `chezLAncienProfesseur` N'Y EST PAS, et c'est délibéré : le réalignement ne déménage un
           événement que vers l'agenda PROPRE d'un professeur, jamais vers celui de
           l'établissement (voir realigner-visios.ts). Or les 22 séances de ce cas au 2026-12-05
           reviennent toutes à un professeur sans compte Google connecté : aucun bouton ne les
           touche aujourd'hui. Les compter ici annoncerait à l'admin « 24 réunions réparables »
           pour 2 que le bouton reprendrait — un chiffre qui ne tient pas la promesse du bouton
           d'à côté. Le constat est rendu séparément, avec ce qu'il implique. */
        aReparer: [...aVenir(audit.supprimes), ...aVenir(audit.introuvables), ...aVenir(audit.sansEvenement)].length,
        fantomes: audit.orphelins.filter((o) => o.aVenir).length,
      },
      supprimes: audit.supprimes.slice(0, MAX_DETAILS),
      introuvables: audit.introuvables.slice(0, MAX_DETAILS),
      chezUnAutreCompte: audit.chezUnAutreCompte.slice(0, MAX_DETAILS),
      chezLAncienProfesseur: audit.chezLAncienProfesseur.slice(0, MAX_DETAILS),
      sansEvenement: audit.sansEvenement.slice(0, MAX_DETAILS),
      orphelins: audit.orphelins.slice(0, MAX_DETAILS),
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json(
      { error: error instanceof Error ? error.message : 'Vérification des agendas impossible.' },
      { status: 500 },
    )
  }
}
