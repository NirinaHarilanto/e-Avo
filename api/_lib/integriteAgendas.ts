import type { createClient } from '@supabase/supabase-js'
import type { Database } from '../../src/types/database.types.js'
import { lireToutesLesLignes } from '../../src/lib/requetesParLots.js'
import { SIGLE_ETABLISSEMENT } from '../../src/lib/visio.js'
import {
  integrationDeLEtablissement,
  integrationPersonnelleDeLaPersonne,
  inventaireAgenda,
  memeAdresseGoogle,
  peutEcrireDansAgenda,
  type HoteAgenda,
} from './google.js'

type ServiceClient = ReturnType<typeof createClient<Database>>

/**
 * COMPARE CE QUE LA BASE PRÉTEND AVEC CE QUE LES AGENDAS GOOGLE CONTIENNENT VRAIMENT.
 *
 * Demandé par le client le 2026-12-05 : « vérifie également si tous les évènements sur google
 * calendar et sur les agendas des professeurs sont intacts, une professeur s'est plaint qu'elle a
 * perdu certains évènements ».
 *
 * EN LECTURE SEULE : rien n'est créé, modifié ni supprimé ici. Deux routes s'en servent —
 * `verifier-agendas.ts`, qui rend simplement compte, et `nettoyer-evenements-fantomes.ts`, qui
 * supprime les doublons constatés. Le code est COMMUN exprès : une suppression décidée sur une
 * logique qui aurait dérivé du diagnostic effacerait de vrais cours.
 *
 * Six anomalies, qui ne se réparent pas de la même façon :
 *
 *  — `supprimes` : l'événement EXISTE encore pour l'API, mais avec `status: 'cancelled'`. Il
 *    n'apparaît dans l'agenda de personne. C'est le cas le plus traître, parce que Google répond
 *    200 : `evenementAccessible` le déclarait intact jusqu'au 2026-12-05, et plus rien ne le
 *    recréait.
 *  — `introuvables` : absent de TOUS les agendas lisibles. Événement supprimé depuis longtemps
 *    (Google finit par les oublier), ou resté dans l'agenda d'un compte Google abandonné.
 *  — `chezUnAutreCompte` : présent, mais pas dans l'agenda que `organisateur_email` annonce.
 *  — `chezLAncienProfesseur` : l'événement est bien là où la base l'annonce, mais ce compte n'est
 *    plus celui du professeur de la séance. Changer de professeur se fait en SQL (0055, 0148),
 *    hors de portée de Google : le cours reste dans l'agenda du précédent et le nouveau ne voit
 *    rien. C'est la forme la plus exacte de « j'ai perdu des évènements », et elle était invisible
 *    jusqu'au 2026-12-05 — 22 séances à venir dans ce cas.
 *  — `sansEvenement` : séance à venir sans aucun `google_event_id` — rien n'a jamais été posé dans
 *    un agenda, en général parce que Google était indisponible à la planification.
 *
 * Et `orphelins`, l'inverse : un événement au titre « HOC - … » dans un agenda, que plus aucune
 * ligne de la base ne réclame. C'est le résidu d'un déménagement incomplet — un cours fantôme en
 * trop dans l'agenda d'un professeur, pas une perte. 89 constatés le 2026-12-05, dont 63 chez une
 * seule professeure pour une élève qu'elle n'avait plus, jusqu'en mars 2027.
 */

export interface Anomalie {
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

export interface Orphelin {
  eventId: string
  compte: string
  titre: string
  debut: string
  aVenir: boolean
}

export interface CompteRendu {
  email: string
  proprietaire: string
  lisible: boolean
  evenements: number
  erreur: string | null
}

export interface Audit {
  fenetre: { debut: string; fin: string }
  comptes: CompteRendu[]
  tousLisibles: boolean
  verifies: number
  supprimes: Anomalie[]
  introuvables: Anomalie[]
  chezUnAutreCompte: Anomalie[]
  chezLAncienProfesseur: Anomalie[]
  sansEvenement: Anomalie[]
  orphelins: Orphelin[]
  /* Les jetons déjà échangés, pour que la route de nettoyage supprime sans refaire un tour
     d'OAuth. Hors JSON : jamais renvoyé au navigateur. */
  hotesParEmail: Map<string, HoteAgenda>
}

export async function auditAgendas(
  serviceClient: ServiceClient,
  etablissementId: string,
  debut: Date,
  fin: Date,
  /* Fenêtre des lectures EN BASE, quand elle doit être plus large que celle des agendas. Un
     événement n'est déclaré orphelin que si aucune ligne chargée ne le réclame : une séance hors
     fenêtre ne réclame rien, et son événement passerait pour un fantôme. Le cas existe dès qu'un
     déplacement de séance a échoué côté Google — la séance est à sa nouvelle date, l'événement
     resté à l'ancienne. Le nettoyage, qui supprime, s'en sert pour charger bien au-delà de ce
     qu'il inventorie ; le diagnostic, qui ne fait que lire, s'en passe. */
  bornesBase?: { debut: Date; fin: Date },
): Promise<Audit> {
  const maintenant = Date.now()

  /* ── Les comptes hôtes : l'établissement, et chaque professeur ayant connecté le sien ── */
  const { data: integrationsPersonnelles } = await serviceClient
    .from('google_integrations_personnelles')
    .select('profile_id, google_email, scope')
    .eq('etablissement_id', etablissementId)

  const { data: profils } = await serviceClient
    .from('profiles')
    .select('id, prenom, nom')
    .eq('etablissement_id', etablissementId)
  const nomDe = new Map((profils ?? []).map((p) => [p.id, [p.prenom, p.nom].filter(Boolean).join(' ') || p.id]))

  const etablissement = await integrationDeLEtablissement(serviceClient, etablissementId).catch(() => null)

  /* Adresse de l'agenda qui DEVRAIT porter les cours de chaque professeur, déduite sans un seul
     appel Google : son compte personnel s'il peut écrire (0107), l'établissement sinon. Même
     arbitrage que `integrationHoteReunion`, dont c'est le miroir en lecture — le refaire par
     échange de jeton coûterait un aller-retour OAuth par professeur. */
  const hoteAttenduDe = new Map<string, string>()
  for (const ligne of integrationsPersonnelles ?? []) {
    if (peutEcrireDansAgenda(ligne.scope)) hoteAttenduDe.set(ligne.profile_id, ligne.google_email)
  }

  const comptes: { email: string; proprietaire: string; hote: HoteAgenda | null; erreur: string | null }[] = []
  if (etablissement) {
    comptes.push({ email: etablissement.googleEmail, proprietaire: 'Établissement', hote: etablissement, erreur: null })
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
  const comptesRendus: CompteRendu[] = []
  const titresHOC = new Map<string, { compte: string; titre: string; debut: string }>()
  const hotesParEmail = new Map<string, HoteAgenda>()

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
    if (compte.hote && lignes) hotesParEmail.set(compte.email, compte.hote)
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
  const bornes = {
    debut: (bornesBase?.debut ?? debut).toISOString(),
    fin: (bornesBase?.fin ?? fin).toISOString(),
  }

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
  const chezLAncienProfesseur: Anomalie[] = []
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
    if (anomalie.organisateurEmail && !memeAdresseGoogle(trouve.compte, anomalie.organisateurEmail)) {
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
    const aVenir = new Date(seance.debut).getTime() > maintenant
    const anomalie: Anomalie = {
      table: 'sessions',
      id: seance.id,
      titre: `Cours ${seance.type === 'collectif' ? 'collectif' : 'individuel'}`,
      debut: seance.debut,
      organisateurEmail: visio?.organisateur_email ?? null,
      professeur: nomDe.get(seance.teacher_id) ?? null,
      eventId: visio?.google_event_id ?? null,
      aVenir,
    }
    examiner(anomalie)
    /* L'événement est là, mais chez qui ? Comparé à l'hôte ATTENDU, et non à `organisateur_email`
       qui, lui, concorde : les deux ne divergent que lorsque la séance a changé de professeur. Le
       passé est hors sujet — le cours a été donné par celui qui l'avait alors. */
    const attendu = hoteAttenduDe.get(seance.teacher_id) ?? etablissement?.googleEmail ?? null
    if (
      aVenir &&
      anomalie.eventId &&
      visio?.organisateur_email &&
      attendu &&
      !memeAdresseGoogle(visio.organisateur_email, attendu)
    ) {
      chezLAncienProfesseur.push({
        ...anomalie,
        detail: `dans l’agenda de ${visio.organisateur_email}, alors que le cours revient à ${attendu}`,
      })
    }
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

  const orphelins: Orphelin[] = [...titresHOC]
    .filter(([eventId]) => !reclames.has(eventId))
    .map(([eventId, e]) => ({
      eventId,
      compte: e.compte,
      titre: e.titre,
      debut: e.debut,
      aVenir: new Date(e.debut).getTime() > maintenant,
    }))

  const trier = (liste: Anomalie[]) => [...liste].sort((a, b) => a.debut.localeCompare(b.debut))

  return {
    /* La fenêtre des AGENDAS, celle que l'écran affiche : c'est elle qui borne ce qui a été
       inventorié, donc ce sur quoi les constats portent. */
    fenetre: { debut: debut.toISOString(), fin: fin.toISOString() },
    comptes: comptesRendus,
    tousLisibles,
    verifies,
    supprimes: trier(supprimes),
    introuvables: trier(introuvables),
    chezUnAutreCompte: trier(chezUnAutreCompte),
    chezLAncienProfesseur: trier(chezLAncienProfesseur),
    sansEvenement: trier(sansEvenement),
    orphelins: orphelins.sort((a, b) => a.debut.localeCompare(b.debut)),
    hotesParEmail,
  }
}
