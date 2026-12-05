import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { lireToutesLesLignes } from '../../src/lib/requetesParLots.js'
import { SIGLE_ETABLISSEMENT } from '../../src/lib/visio.js'
import {
  integrationDeLEtablissement,
  integrationPersonnelleDeLaPersonne,
  inventaireAgenda,
  type HoteAgenda,
} from '../_lib/google.js'

export const config = { runtime: 'edge' }

/**
 * VÉRIFIE QUE CE QUE LA BASE PRÉTEND EXISTE VRAIMENT DANS LES AGENDAS GOOGLE.
 *
 * Demandé par le client le 2026-12-05 : « vérifie également si tous les évènements sur google
 * calendar et sur les agendas des professeurs sont intacts, une professeur s'est plaint qu'elle a
 * perdu certains évènements ».
 *
 * EN LECTURE SEULE, ENTIÈREMENT. Aucun événement n'est créé, modifié ni supprimé, aucune ligne
 * n'est réécrite : cette route ne fait que comparer et rendre compte. La réparation, elle, passe
 * par « Réunions déjà planifiées » (`realigner-visios.ts`), qui recrée ce qui manque et renvoie
 * les invitations — une opération qui écrit aux participants, et qui doit donc rester un geste
 * décidé, pas un effet de bord d'un diagnostic.
 *
 * Quatre anomalies, qui ne se réparent pas de la même façon :
 *
 *  — `supprimes` : l'événement EXISTE encore pour l'API, mais avec `status: 'cancelled'`. Il
 *    n'apparaît dans l'agenda de personne. C'est le cas le plus traître, parce que Google répond
 *    200 : `evenementAccessible` le déclarait intact jusqu'au 2026-12-05, et plus rien ne le
 *    recréait. C'est très probablement ce qu'a vécu la professeure.
 *  — `introuvables` : absent de TOUS les agendas lisibles. Événement supprimé depuis longtemps
 *    (Google finit par les oublier), ou resté dans l'agenda d'un compte Google abandonné.
 *  — `chezUnAutreCompte` : présent, mais pas dans l'agenda que `organisateur_email` annonce. La
 *    séance a changé de professeur, ou le déménagement prévu par 0107 n'a jamais abouti.
 *  — `sansEvenement` : séance à venir sans aucun `google_event_id` — rien n'a jamais été posé
 *    dans un agenda, en général parce que Google était indisponible à la planification.
 *
 * Et `orphelins`, l'inverse : un événement au titre « HOC - … » dans un agenda, que plus aucune
 * ligne de la base ne réclame. C'est un doublon laissé par un déménagement incomplet, pas une
 * perte — il s'affiche en trop dans l'agenda du professeur.
 *
 * FENÊTRE PAR DÉFAUT : trente jours en arrière, deux cent quarante en avant. Le passé proche
 * donne le contexte sans gonfler l'inventaire ; au-delà, régénérer un événement n'aurait aucun
 * sens, le cours a été donné.
 */

const JOURS_PASSES_PAR_DEFAUT = 30
const JOURS_A_VENIR_PAR_DEFAUT = 240
/* Les compteurs sont toujours exacts ; seules les listes détaillées sont tronquées, pour qu'une
   réponse reste lisible et transportable même si des centaines de réunions sont concernées. */
const MAX_DETAILS = 200

interface Anomalie {
  table: string
  id: string
  titre: string
  debut: string
  /* Ce qui sépare une anomalie À RÉPARER d'un simple constat : seules les réunions en cours ou à
     venir sont reprises par le réalignement, et recréer l'événement d'un cours déjà donné
     n'apprendrait rien à personne. Un cours passé dont l'événement a été effacé — souvent par le
     professeur lui-même, après coup — est donc signalé, mais sans rien à faire. */
  aVenir: boolean
  organisateurEmail: string | null
  professeur: string | null
  eventId: string | null
  detail?: string
}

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

    /* ── Les comptes hôtes : l'établissement, et chaque professeur ayant connecté le sien ── */
    const { data: integrationsPersonnelles } = await serviceClient
      .from('google_integrations_personnelles')
      .select('profile_id, google_email')
      .eq('etablissement_id', etablissementId)

    const { data: profils } = await serviceClient
      .from('profiles')
      .select('id, prenom, nom')
      .eq('etablissement_id', etablissementId)
    const nomDe = new Map(
      (profils ?? []).map((p) => [p.id, [p.prenom, p.nom].filter(Boolean).join(' ') || p.id]),
    )

    const etablissement = await integrationDeLEtablissement(serviceClient, etablissementId).catch(() => null)

    const comptes: { email: string; proprietaire: string; hote: HoteAgenda | null; erreur: string | null }[] = []
    if (etablissement) {
      comptes.push({
        email: etablissement.googleEmail,
        proprietaire: 'Établissement',
        hote: etablissement,
        erreur: null,
      })
    }
    /* Résolus en parallèle : chaque intégration coûte un échange de jeton OAuth, et les enchaîner
       consommerait le budget d'exécution avant le premier inventaire. */
    const resolus = await Promise.all(
      (integrationsPersonnelles ?? []).map(async (ligne) => {
        try {
          const hote = await integrationPersonnelleDeLaPersonne(serviceClient, ligne.profile_id)
          return { ligne, hote, erreur: hote ? null : 'Aucun jeton enregistré.' }
        } catch (erreur) {
          return {
            ligne,
            hote: null,
            erreur: erreur instanceof Error ? erreur.message : 'Connexion Google indisponible.',
          }
        }
      }),
    )
    for (const { ligne, hote, erreur } of resolus) {
      comptes.push({
        email: ligne.google_email,
        proprietaire: nomDe.get(ligne.profile_id) ?? ligne.profile_id,
        hote,
        erreur,
      })
    }

    /* ── Inventaire de chaque agenda lisible ── */
    const presents = new Map<string, { compte: string; annule: boolean; titre: string }>()
    const comptesRendus: { email: string; proprietaire: string; lisible: boolean; evenements: number; erreur: string | null }[] = []
    const titresHOC = new Map<string, { compte: string; titre: string; debut: string }>()

    const inventaires = await Promise.all(
      comptes.map(async (compte) => {
        if (!compte.hote) return { compte, lignes: null, erreur: compte.erreur ?? 'Compte illisible.' }
        try {
          return { compte, lignes: await inventaireAgenda(compte.hote, debut, fin), erreur: null }
        } catch (erreur) {
          return {
            compte,
            lignes: null,
            erreur: erreur instanceof Error ? erreur.message : 'Lecture de l’agenda impossible.',
          }
        }
      }),
    )

    for (const { compte, lignes, erreur } of inventaires) {
      comptesRendus.push({
        email: compte.email,
        proprietaire: compte.proprietaire,
        lisible: Boolean(lignes),
        evenements: lignes?.filter((l) => !l.annule).length ?? 0,
        erreur,
      })
      for (const ligne of lignes ?? []) {
        /* Un événement présent et non annulé gagne toujours sur une occurrence annulée du même
           identifiant : une série peut avoir une instance supprimée alors que le maître vit. */
        const connu = presents.get(ligne.id)
        if (!connu || (connu.annule && !ligne.annule)) {
          presents.set(ligne.id, { compte: compte.email, annule: ligne.annule, titre: ligne.titre })
        }
        if (ligne.serieId && !presents.has(ligne.serieId)) {
          presents.set(ligne.serieId, { compte: compte.email, annule: ligne.annule, titre: ligne.titre })
        }
        if (!ligne.annule && ligne.titre.startsWith(SIGLE_ETABLISSEMENT)) {
          titresHOC.set(ligne.id, { compte: compte.email, titre: ligne.titre, debut: ligne.debut })
        }
      }
    }

    const tousLisibles = comptesRendus.every((c) => c.lisible)

    /* ── Ce que la base prétend ── */
    const bornes = { debut: debut.toISOString(), fin: fin.toISOString() }

    const { data: seances } = await lireToutesLesLignes((d, f) =>
      serviceClient
        .from('sessions')
        .select('id, debut, type, statut, teacher_id')
        .eq('etablissement_id', etablissementId)
        .gte('debut', bornes.debut)
        .lte('debut', bornes.fin)
        .order('id')
        .range(d, f),
    )
    const { data: visios } = await lireToutesLesLignes((d, f) =>
      serviceClient
        .from('video_sessions')
        .select('session_id, google_event_id, organisateur_email, provider')
        .order('session_id')
        .range(d, f),
    )
    const visioParSeance = new Map(visios.map((v) => [v.session_id, v]))

    const { data: rdv } = await serviceClient
      .from('rendez_vous')
      .select('id, google_event_id, debut')
      .eq('etablissement_id', etablissementId)
      .gte('debut', bornes.debut)
      .lte('debut', bornes.fin)
    const { data: evenements } = await serviceClient
      .from('evenements_admin')
      .select('id, google_event_id, debut, titre, cree_par')
      .eq('etablissement_id', etablissementId)
      .gte('debut', bornes.debut)
      .lte('debut', bornes.fin)
    const { data: creneaux } = await serviceClient
      .from('creneaux_test_positionnement')
      .select('id, google_event_id, debut')
      .eq('etablissement_id', etablissementId)
      .gte('debut', bornes.debut)
      .lte('debut', bornes.fin)

    const supprimes: Anomalie[] = []
    const introuvables: Anomalie[] = []
    const chezUnAutreCompte: Anomalie[] = []
    const sansEvenement: Anomalie[] = []
    const reclames = new Set<string>()
    let verifies = 0

    function examiner(anomalie: Anomalie) {
      if (!anomalie.eventId) {
        /* Une séance passée sans événement d'agenda n'est pas une perte à réparer : le cours a eu
           lieu, et régénérer son invitation n'apprendrait rien à personne. */
        if (anomalie.aVenir) sansEvenement.push(anomalie)
        return
      }
      /* Réclamé ici aussi — pour les rendez-vous, événements d'agenda et créneaux de test, qui
         passent tous par cette fonction. La boucle des séances le fait de son côté, avant son
         filtre de statut ; les deux ajouts sont sans effet l'un sur l'autre. */
      reclames.add(anomalie.eventId)
      verifies += 1
      const trouve = presents.get(anomalie.eventId)
      if (!trouve) {
        /* Sans la totalité des agendas, « absent » ne veut rien dire : il peut dormir dans celui
           qu'on n'a pas pu lire. On ne l'annonce donc pas comme perdu. */
        if (tousLisibles) introuvables.push(anomalie)
        return
      }
      if (trouve.annule) {
        supprimes.push({ ...anomalie, detail: `supprimé dans l’agenda de ${trouve.compte}` })
        return
      }
      if (anomalie.organisateurEmail && trouve.compte !== anomalie.organisateurEmail) {
        chezUnAutreCompte.push({
          ...anomalie,
          detail: `présent chez ${trouve.compte}, annoncé chez ${anomalie.organisateurEmail}`,
        })
      }
    }

    for (const seance of seances) {
      const visio = visioParSeance.get(seance.id) ?? null
      /* L'ÉVÉNEMENT EST RÉCLAMÉ QUEL QUE SOIT LE STATUT DE LA SÉANCE. Un cours terminé ou annulé
         garde le sien dans l'agenda, et c'est voulu : le professeur doit pouvoir relire son mois.
         Sans cette ligne, chacun de ces événements passait pour un doublon sans propriétaire —
         365 faux orphelins annoncés au premier essai, pour 365 cours bel et bien donnés. */
      if (visio?.google_event_id) reclames.add(visio.google_event_id)
      /* Une séance annulée ou close n'a plus d'événement à tenir à jour : son absence de l'agenda
         est le résultat normal de son annulation. */
      if (seance.statut !== 'planifiee') continue
      examiner({
        table: 'sessions',
        id: seance.id,
        titre: `Cours ${seance.type === 'collectif' ? 'collectif' : 'individuel'}`,
        debut: seance.debut,
        organisateurEmail: visio?.organisateur_email ?? null,
        professeur: nomDe.get(seance.teacher_id) ?? null,
        eventId: visio?.google_event_id ?? null,
        aVenir: new Date(seance.debut).getTime() > maintenant,
      })
    }
    for (const ligne of rdv ?? []) {
      examiner({
        table: 'rendez_vous',
        id: ligne.id,
        titre: 'Rendez-vous de prospection',
        debut: ligne.debut,
        organisateurEmail: etablissement?.googleEmail ?? null,
        professeur: null,
        eventId: ligne.google_event_id,
        aVenir: new Date(ligne.debut).getTime() > maintenant,
      })
    }
    for (const ligne of evenements ?? []) {
      examiner({
        table: 'evenements_admin',
        id: ligne.id,
        titre: ligne.titre ?? 'Événement d’agenda',
        debut: ligne.debut,
        organisateurEmail: null,
        professeur: ligne.cree_par ? (nomDe.get(ligne.cree_par) ?? null) : null,
        eventId: ligne.google_event_id,
        aVenir: new Date(ligne.debut).getTime() > maintenant,
      })
    }
    for (const ligne of creneaux ?? []) {
      examiner({
        table: 'creneaux_test_positionnement',
        id: ligne.id,
        titre: 'Créneau de test oral',
        debut: ligne.debut,
        organisateurEmail: etablissement?.googleEmail ?? null,
        professeur: null,
        eventId: ligne.google_event_id,
        aVenir: new Date(ligne.debut).getTime() > maintenant,
      })
    }

    const orphelins = [...titresHOC]
      .filter(([eventId]) => !reclames.has(eventId))
      .map(([eventId, e]) => ({ eventId, compte: e.compte, titre: e.titre, debut: e.debut }))

    const trier = (liste: Anomalie[]) => [...liste].sort((a, b) => a.debut.localeCompare(b.debut))

    return Response.json({
      fenetre: bornes,
      comptes: comptesRendus,
      tousLisibles,
      resume: {
        verifies,
        intacts: verifies - supprimes.length - introuvables.length,
        supprimes: supprimes.length,
        introuvables: introuvables.length,
        chezUnAutreCompte: chezUnAutreCompte.length,
        sansEvenement: sansEvenement.length,
        orphelins: orphelins.length,
        /* LE SEUL CHIFFRE SUR LEQUEL AGIR : les réunions encore à venir dont l'événement manque
           ou a été effacé. C'est exactement ce que « Réunions déjà planifiées » répare. Le reste
           est du constat sur des cours déjà donnés. */
        aReparer: [...supprimes, ...introuvables, ...sansEvenement].filter((a) => a.aVenir).length,
      },
      supprimes: trier(supprimes).slice(0, MAX_DETAILS),
      introuvables: trier(introuvables).slice(0, MAX_DETAILS),
      chezUnAutreCompte: trier(chezUnAutreCompte).slice(0, MAX_DETAILS),
      sansEvenement: trier(sansEvenement).slice(0, MAX_DETAILS),
      orphelins: orphelins.sort((a, b) => a.debut.localeCompare(b.debut)).slice(0, MAX_DETAILS),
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
