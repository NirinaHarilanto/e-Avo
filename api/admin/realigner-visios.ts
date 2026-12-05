import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { lireToutesLesLignes } from '../../src/lib/requetesParLots.js'
import {
  creerEvenementVisio,
  domaineVisio,
  evenementAccessible,
  integrationDeLEtablissement,
  integrationHoteReunion,
  integrationPersonnelleDeLaPersonne,
  lienMeetDeLEvenement,
  modifierEvenementVisio,
  nouveauLienVisio,
  supprimerEvenement,
  type FournisseurVisio,
  type HoteAgenda,
  type HoteReunion,
} from '../_lib/google.js'
import { emailsParticipants } from '../_lib/creerSeance.js'

export const config = { runtime: 'edge' }

const PREFIXE_MEET = 'https://meet.google.com/'

/**
 * Réaligne les réunions en cours et à venir sur les règles en vigueur, au nombre de deux :
 *
 *  - le FOURNISSEUR : Google Meet pour l'individuel et le duo (appels diagnostic, cours,
 *    rendez-vous d'agenda), Jitsi pour le collectif (cours collectifs, sessions de test oral) —
 *    voir `FournisseurVisio` dans `_lib/google.ts` ;
 *  - l'HÔTE, depuis 0107 : la réunion d'un cours doit vivre dans l'agenda Google du PROFESSEUR qui
 *    le donne, pas dans celui de l'établissement. Les séances planifiées avant ce changement sont
 *    donc recréées chez le professeur et retirées de l'agenda de l'établissement, pour que ce soit
 *    lui qui invite ses élèves et que l'admin cesse d'être destinataire d'office.
 *
 * HISTOIRE DE CETTE ROUTE, parce qu'elle explique ce qu'elle rattrape. Deux fois le code est
 * passé à « tout Jitsi » — le 2026-10-07, l'établissement vivant alors sur un Gmail gratuit, puis
 * le 2026-12-04, au motif que l'hôte d'un cours est le Gmail personnel de son professeur (0107).
 * Deux fois la règle d'or du client a ramené l'individuel et le duo sur Meet, le 2026-10-09 puis
 * le 2026-12-05 — cette dernière fois après qu'une professeure a vu TOUS ses cours individuels
 * devenir des liens Jitsi. Cette route est l'outil de bascule : à chaque changement de règle,
 * c'est elle qui rattrape les réunions déjà planifiées sous l'ancienne.
 *
 * Elle reste aussi l'outil de secours d'origine : si l'instance Jitsi configurée change
 * (`VISIO_DOMAINE`), les réunions encore sur l'ancienne sont régénérées au passage.
 *
 * Le nouveau lien est enregistré en base ET posé sur l'événement Google Calendar correspondant —
 * `sendUpdates=all` fait que Google renvoie lui-même l'invitation à jour à chaque participant, qui
 * reçoit donc le nouveau lien sans qu'on écrive le moindre e-mail.
 *
 * Idempotente et relançable : une réunion déjà conforme est ignorée, donc un second appel ne
 * redistribue pas de nouveaux liens aux participants.
 *
 * Portée : les réunions EN COURS et À VENIR, c'est-à-dire celles dont la fin n'est pas passée.
 * Une réunion commencée il y a dix minutes et prévue pour une heure est donc traitée — un élève
 * peut encore essayer de la rejoindre. Les réunions terminées sont laissées telles quelles :
 * régénérer le lien d'un cours déjà donné n'apporte rien et enverrait une invitation inutile.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId } = await requireAdmin(request)
    const integration = await integrationDeLEtablissement(serviceClient, etablissementId).catch(() => null)
    const domaine = domaineVisio()

    const conforme = (lien: string | null, cible: FournisseurVisio) =>
      cible === 'google_meet' ? (lien ?? '').startsWith(PREFIXE_MEET) : (lien ?? '').startsWith(domaine)

    /* Inclure les réunions EN COURS suppose de comparer `debut + duree_minutes` à l'instant
       présent, ce que PostgREST ne sait pas exprimer dans un filtre. On élargit donc la requête
       de six heures en arrière — au-delà de toute durée de séance plausible — puis on écarte en
       mémoire celles réellement terminées. */
    const maintenant = Date.now()
    const plancher = new Date(maintenant - 6 * 60 * 60 * 1000).toISOString()
    const enCoursOuAVenir = (debut: string, dureeMinutes: number | null) =>
      new Date(debut).getTime() + (dureeMinutes ?? 60) * 60_000 > maintenant

    /* `change` sépare « j'ai changé le service de cette réunion » de « je l'ai examinée et son
       lien est resté le même ». Sans cette distinction, les compteurs mentaient : le 2026-12-05,
       une reprise annonçait « 195 réunions mises à jour, 151 vers Jitsi » alors que ces 151
       étaient DÉJÀ sur Jitsi et gardaient leur salle — l'admin lisait une rétrogradation massive
       là où rien n'avait bougé. Voir feedback_chiffres_du_point_de_vue_client. */
    const rapport: {
      table: string
      id: string
      fournisseur: FournisseurVisio
      change: boolean
      calendrier: 'mis a jour' | 'non synchronise'
    }[] = []
    const echecs: { table: string; id: string; raison: string }[] = []
    /* Séances dont le lien est désormais conforme mais dont l'événement Google n'a pas pu être
       déménagé chez son hôte attendu. Ce n'est pas un échec — la réunion est utilisable — mais
       c'est un reste à faire, et il doit se lire dans la réponse plutôt que de disparaître. */
    const nonDeplacees: { id: string; raison: string }[] = []

    /* Budget de temps, et non un nombre d'éléments fixe : la fonction tourne en runtime edge, dont
       Vercel coupe l'exécution au-delà de ~25 s. Chaque réunion coûte jusqu'à quatre appels à
       Google (vérifier l'événement, le créer, y attacher Meet, réécrire sa description), soit
       près de deux secondes — au premier essai du client, 14 réunions sur 92 ont été traitées
       avant que la requête ne soit coupée et que l'écran n'affiche « Le réalignement a échoué »,
       alors que le travail avait bel et bien commencé.
       Borner par le temps plutôt que par le nombre reste juste quelle que soit la lenteur de
       Google ce jour-là ; l'appelant rappelle la route tant qu'il reste du travail (`restant`). */
    const echeance = Date.now() + 14_000
    const tempsRestant = () => Date.now() < echeance

    /* Le lien de remplacement dépend de la cible : une salle Jitsi se fabrique hors de Google,
       un lien Meet ne peut naître QUE sur un événement Calendar existant. Sans événement — compte
       Google déconnecté au moment de la création — la réunion retombe donc sur Jitsi, qui reste
       un lien utilisable, plutôt que de rester sans rien.

       `hote` est explicite depuis 0107 : l'événement d'une séance vit dans l'agenda du professeur
       dès qu'il en a connecté un, et seul ce compte peut y attacher un Meet. */
    async function lienPour(
      cible: FournisseurVisio,
      eventId: string | null,
      hote: HoteAgenda | null,
      /* La salle DÉJÀ distribuée aux participants. Indispensable : voir le repli juste en dessous. */
      lienExistant: string | null,
    ): Promise<{ lien: string; fournisseur: FournisseurVisio }> {
      if (cible === 'google_meet' && hote && eventId) {
        const lienMeet = await lienMeetDeLEvenement(hote, eventId).catch(() => null)
        if (lienMeet) return { lien: lienMeet, fournisseur: 'google_meet' }
      }
      /* MEET REFUSÉ — ON REPREND LA SALLE EN PLACE, ON N'EN TIRE PAS UNE NEUVE. Quota Calendar
         épuisé, événement hors de portée : la réunion retombe sur Jitsi, qui reste ouvrable. Mais
         si elle y est déjà, en tirer une autre condamnerait la salle que les participants viennent
         de recevoir, et leur renverrait une invitation pour rien — à CHAQUE passage, puisque la
         séance reste non conforme tant que Meet refuse.
         Mesuré le 2026-12-05 : le quota de Google était épuisé sur plusieurs comptes de
         professeurs, et chaque relance aurait redistribué 279 salles différentes. */
      if (lienExistant && lienExistant.startsWith(domaine)) {
        return { lien: lienExistant, fournisseur: 'jitsi' }
      }
      return { lien: nouveauLienVisio(), fournisseur: 'jitsi' }
    }

    /* Un hôte par personne, mémorisé : résoudre une intégration coûte un échange de jeton OAuth,
       et une même personne porte en général plusieurs réunions du lot. Sans ce cache, un
       professeur avec vingt séances consommerait vingt allers-retours Google sur un budget total
       de quatorze secondes. `null` est mémorisé aussi — c'est une réponse comme une autre. */
    const hotesParPersonne = new Map<string, HoteReunion | null>()
    async function hotePour(organisateurId: string | null): Promise<HoteReunion | null> {
      const cle = organisateurId ?? '—'
      if (!hotesParPersonne.has(cle)) {
        hotesParPersonne.set(
          cle,
          await integrationHoteReunion(serviceClient, { organisateurId, etablissementId }).catch(() => null),
        )
      }
      return hotesParPersonne.get(cle) ?? null
    }

    /* L'agenda qui porte RÉELLEMENT l'événement, retrouvé depuis `organisateur_email` — et non
       celui qui DEVRAIT le porter (`hotePour`). Les deux diffèrent dès qu'une séance a changé de
       professeur : l'événement reste dans l'agenda du précédent. Seul ce compte-là peut y poser le
       nouveau lien, et c'est le seul moyen de prévenir les participants quand déménager
       l'événement est impossible (voir le repli plus bas). */
    const hotesParEmail = new Map<string, HoteAgenda | null>()
    async function hoteParEmail(email: string | null): Promise<HoteAgenda | null> {
      if (!email) return null
      if (!hotesParEmail.has(email)) {
        let trouve: HoteAgenda | null = integration?.googleEmail === email ? integration : null
        if (!trouve) {
          const { data } = await serviceClient
            .from('google_integrations_personnelles')
            .select('profile_id')
            .eq('google_email', email)
            .maybeSingle()
          trouve = data
            ? await integrationPersonnelleDeLaPersonne(serviceClient, data.profile_id).catch(() => null)
            : null
        }
        hotesParEmail.set(email, trouve)
      }
      return hotesParEmail.get(email) ?? null
    }

    // ── Rendez-vous de prospection (appel diagnostic : individuel ou duo) ──────
    const { data: rdv } = await serviceClient
      .from('rendez_vous')
      .select('id, google_event_id, lien_meet, debut, duree_minutes')
      .eq('etablissement_id', etablissementId)
      .not('lien_meet', 'is', null)
      .gte('debut', plancher)

    const rdvATraiter = (rdv ?? []).filter((l) => enCoursOuAVenir(l.debut, l.duree_minutes) && !conforme(l.lien_meet, 'google_meet'))
    let restant = 0
    /* Réunions qui DEVAIENT passer sur Google Meet et n'ont pas pu : Google a refusé d'attacher la
       visioconférence, le plus souvent parce que le quota Calendar du compte hôte est épuisé. Elles
       gardent leur salle Jitsi, qui reste ouvrable, et un passage ultérieur les reprendra.
       Compté et RENDU à l'appelant : sans ce chiffre, l'écran annonçait « 279 réunions mises à
       jour, 279 vers Jitsi » à un admin qui venait justement de demander Meet — un succès affiché
       pour un travail non fait. */
    let meetRefuse = 0

    for (const ligne of rdvATraiter) {
      if (!tempsRestant()) {
        restant += 1
        continue
      }
      /* Un appel diagnostic est un rendez-vous de l'établissement : son hôte reste le compte
         officiel, pas celui d'un professeur. */
      const { lien, fournisseur } = await lienPour('google_meet', ligne.google_event_id, integration, ligne.lien_meet)
      if (fournisseur === 'jitsi') meetRefuse += 1
      const { error } = await serviceClient.from('rendez_vous').update({ lien_meet: lien }).eq('id', ligne.id)
      if (error) {
        echecs.push({ table: 'rendez_vous', id: ligne.id, raison: error.message })
        continue
      }
      rapport.push({
        change: lien !== ligne.lien_meet,
        table: 'rendez_vous',
        id: ligne.id,
        fournisseur,
        /* Lien inchangé : rien à reposer. `sendUpdates=all` ferait partir une invitation à chaque
           modification, et réécrire la même adresse ne réveillerait les participants pour rien. */
        calendrier: lien === ligne.lien_meet ? 'mis a jour' : await poser(integration, ligne.google_event_id, lien),
      })
    }

    // ── Événements d'agenda (admin et professeurs) ────────────────────────────
    /* `cree_par` : l'événement d'un professeur vit dans SON agenda depuis 0107, c'est donc son
       compte qu'il faut présenter à Google — l'établissement y récolterait un 404. */
    const { data: evenements } = await serviceClient
      .from('evenements_admin')
      .select('id, google_event_id, lien_meet, debut, duree_minutes, cree_par')
      .eq('etablissement_id', etablissementId)
      .not('lien_meet', 'is', null)
      .gte('debut', plancher)

    const evenementsATraiter = (evenements ?? []).filter(
      (l) => enCoursOuAVenir(l.debut, l.duree_minutes) && !conforme(l.lien_meet, 'google_meet'),
    )
    /* Mêmes raisons que pour les séances plus bas : les hôtes sont résolus en parallèle et hors
       budget, pas un par un au fil de la boucle. */
    await Promise.all([...new Set(evenementsATraiter.map((l) => l.cree_par))].map((id) => hotePour(id)))

    for (const ligne of evenementsATraiter) {
      if (!tempsRestant()) {
        restant += 1
        continue
      }
      const hoteEvenement = await hotePour(ligne.cree_par)
      const { lien, fournisseur } = await lienPour('google_meet', ligne.google_event_id, hoteEvenement, ligne.lien_meet)
      if (fournisseur === 'jitsi') meetRefuse += 1
      const { error } = await serviceClient.from('evenements_admin').update({ lien_meet: lien }).eq('id', ligne.id)
      if (error) {
        echecs.push({ table: 'evenements_admin', id: ligne.id, raison: error.message })
        continue
      }
      rapport.push({
        change: lien !== ligne.lien_meet,
        table: 'evenements_admin',
        id: ligne.id,
        fournisseur,
        calendrier: lien === ligne.lien_meet ? 'mis a jour' : await poser(hoteEvenement, ligne.google_event_id, lien),
      })
    }

    // ── Sessions de test oral (collectif : restent sur Jitsi) ─────────────────
    const { data: creneaux } = await serviceClient
      .from('creneaux_test_positionnement')
      .select('id, google_event_id, lien_visio, debut, duree_minutes')
      .eq('etablissement_id', etablissementId)
      .not('lien_visio', 'is', null)
      .gte('debut', plancher)

    for (const ligne of (creneaux ?? []).filter((l) => enCoursOuAVenir(l.debut, l.duree_minutes) && !conforme(l.lien_visio, 'jitsi'))) {
      if (!tempsRestant()) {
        restant += 1
        continue
      }
      const lien = nouveauLienVisio()
      const { error } = await serviceClient
        .from('creneaux_test_positionnement')
        .update({ lien_visio: lien })
        .eq('id', ligne.id)
      if (error) {
        echecs.push({ table: 'creneaux_test_positionnement', id: ligne.id, raison: error.message })
        continue
      }
      rapport.push({
        table: 'creneaux_test_positionnement',
        id: ligne.id,
        fournisseur: 'jitsi',
        change: lien !== ligne.lien_visio,
        calendrier: await poser(integration, ligne.google_event_id, lien),
      })
    }

    // ── Séances de cours ──────────────────────────────────────────────────────
    /* Deux requêtes plutôt qu'une jointure : PostgREST ne reconnaît pas la relation entre
       `video_sessions` et `sessions`, et une jointure non résolue ne lève pas d'erreur — elle
       renvoie simplement zéro ligne, et aucune séance ne serait traitée sans que rien ne le
       signale. C'est aussi `sessions.type` qui décide ici du fournisseur. */
    const { data: seances } = await serviceClient
      .from('sessions')
      .select('id, debut, duree_minutes, type, teacher_id, cohort_class_id')
      .eq('etablissement_id', etablissementId)
      .eq('statut', 'planifiee')
      .gte('debut', plancher)

    const seancesConcernees = new Map(
      (seances ?? []).filter((s) => enCoursOuAVenir(s.debut, s.duree_minutes)).map((s) => [s.id, s]),
    )

    /* Les séances `stub` sont incluses, contrairement à la version du 2026-10-07 qui les écartait :
       ce sont des séances dont la visio n'a JAMAIS pu être créée (aucun compte Google connecté à
       l'époque), donc sans lien du tout. Elles étaient les plus mal loties, et il n'y avait aucune
       raison de les laisser au seul rattrapage manuel, séance par séance, de « Générer le lien ».
       Une séance sans ligne `video_sessions` du tout est traitée de la même façon. */
    /* `organisateur_email` est lu, et pas seulement écrit : c'est lui qui dit quel compte héberge
       la réunion, donc s'il faut la déménager vers l'agenda du professeur (0107). */
    /* Page par page : PostgREST s'arrête à 1000 lignes sans le dire, et cette table en
       comptait 1332 le 2026-12-04 (voir lireToutesLesLignes). Une visio absente de cette
       carte passe pour une séance SANS lien — ici, la plus mauvaise conclusion possible. */
    const { data: visios } = await lireToutesLesLignes((debut, fin) =>
      serviceClient
        .from('video_sessions')
        .select('session_id, google_event_id, room_ref, provider, organisateur_email')
        .order('session_id')
        .range(debut, fin),
    )

    const visioParSeance = new Map((visios ?? []).map((v) => [v.session_id, v]))

    /* Les hôtes de tous les professeurs concernés sont résolus EN PARALLÈLE, avant la boucle, et
       hors du budget de temps. Les résoudre au fil de l'eau coûterait un échange de jeton OAuth
       séquentiel par professeur : avec une vingtaine d'enseignants, le budget de quatorze secondes
       pouvait être épuisé avant qu'une seule réunion n'ait été traitée — et une route qui ne
       progresse pas arrête la boucle d'appels côté écran (`traitees === 0`), laissant le
       réalignement bloqué sans que rien n'explique pourquoi. En parallèle, l'ensemble coûte à peu
       près le temps d'un seul appel. */
    await Promise.all(
      [...new Set([...seancesConcernees.values()].map((s) => s.teacher_id))].map((id) => hotePour(id)),
    )

    for (const seance of seancesConcernees.values()) {
      const visio = visioParSeance.get(seance.id) ?? null
      /* La règle d'or : Meet pour l'individuel et le duo, Jitsi pour le collectif. C'est ce
         passage qui rattrape les 279 séances individuelles à venir restées sur Jitsi au
         2026-12-05 — celles qu'une professeure a signalées. Voir FournisseurVisio. */
      const cible: FournisseurVisio = seance.type === 'collectif' ? 'jitsi' : 'google_meet'

      /* Hôte attendu = le professeur de la séance dès qu'il a connecté son compte (0107). Résolu
         AVANT le test de conformité, parce qu'il en fait désormais partie : une réunion dont le
         lien est pourtant du bon type doit quand même être déménagée si elle est hébergée par le
         mauvais compte. C'est ce qui fait de cette route l'outil de bascule des réunions déjà
         planifiées sous l'ancienne règle. Le cache de `hotePour` borne le coût au nombre de
         professeurs concernés, pas au nombre de séances. */
      const hoteSeance = await hotePour(seance.teacher_id)
      /* DÉMÉNAGER N'A DE SENS QUE VERS L'AGENDA PROPRE D'UN PROFESSEUR. L'établissement n'est
         qu'un REPLI de `integrationHoteReunion` quand le professeur n'a rien connecté : y
         transporter un événement déjà existant ne rapproche de la règle 0107 en rien, et coûte
         une création d'événement plus une invitation renvoyée à tout le monde.
         Sans cette distinction, 24 séances à venir ne pouvaient plus jamais être conformes le
         2026-12-04 : leur professeur avait changé, le nouveau n'avait aucun compte Google, et
         l'hôte attendu retombait donc sur l'établissement — qui ne possédait pas leur événement.
         Chaque passage les reprenait, échouait sur le quota Google, et renvoyait aux participants
         une invitation identique. Le réalignement ne s'arrêtait jamais.
         `organisateur_email` absent est encore traité comme à déménager, mais seulement quand un
         professeur est l'hôte attendu : hôte inconnu contre hôte connu, le doute mérite un
         passage. L'adresse est écrite dans la même opération, donc le suivant trouve la séance
         conforme — l'ensemble reste idempotent. */
      const chezLeBonHote =
        hoteSeance?.type === 'professeur'
          ? Boolean(visio?.organisateur_email) && visio?.organisateur_email === hoteSeance.googleEmail
          : true
      if (visio && visio.provider !== 'stub' && conforme(visio.room_ref, cible) && chezLeBonHote) continue
      if (!tempsRestant()) {
        restant += 1
        continue
      }

      /* Trois cas mènent à recréer l'événement plutôt qu'à retoucher l'existant :
         - aucun événement Calendar (séance `stub`, ou créée compte Google déconnecté) ;
         - un événement qui appartient à l'agenda d'un compte Google PRÉCÉDENT. Un changement de
           compte (`harionlineclub.app@gmail.com` → `admin@harionlineclub.com`, le 2026-10-09) y
           laisse les réunions déjà planifiées, où le nouveau jeton n'a aucun droit : ni pour
           attacher un Meet, ni pour poser un lien ;
         - un événement hébergé par l'établissement alors que le professeur a désormais le sien
           (0107) : il faut qu'il renaisse dans l'agenda du professeur pour que ce soit lui, et
           non l'admin, qui invite ses élèves. */
      const evenementUtilisable =
        visio?.google_event_id && hoteSeance && chezLeBonHote
          ? await evenementAccessible(hoteSeance, visio.google_event_id)
          : false

      if (!evenementUtilisable && hoteSeance) {
        try {
          const inscrits = await serviceClient.from('session_enrollments').select('student_id').eq('session_id', seance.id)
          const participants = await emailsParticipants(
            serviceClient,
            seance.teacher_id,
            (inscrits.data ?? []).map((i) => i.student_id),
            seance,
          )
          const cree = await creerEvenementVisio(hoteSeance, {
            titre: participants.titreCours,
            description: 'Cours planifié depuis Hari Online Club.',
            debut: seance.debut,
            dureeMinutes: seance.duree_minutes ?? 60,
            emailsInvites: participants.emails.filter((email) => email !== hoteSeance.googleEmail),
            fournisseur: cible,
          })

          /* L'ancien événement est retiré de l'agenda qui le portait, sinon la réunion y
             resterait en double — l'ancienne occurrence chez l'établissement, la nouvelle chez le
             professeur — et l'agenda de l'admin afficherait deux fois le même cours. Les DEUX
             comptes sont tentés depuis le 2026-10-11 : avec le seul jeton de l'établissement, un
             événement déjà hébergé par le professeur renvoyait 404 et survivait dans son agenda.
             Chaque jeton n'ouvre que son propre agenda, donc tenter les deux ne touche jamais
             celui d'un tiers. Best effort : un événement hérité d'un compte Google abandonné
             reste de toute façon hors de portée.

             LE COMPTE NOTÉ DANS `organisateur_email` EST TENTÉ LUI AUSSI, et c'est le seul qui
             compte quand la séance a changé de professeur : l'événement est alors chez le
             PRÉCÉDENT, qui n'est ni le nouvel hôte ni l'établissement. Sans lui, chaque transfert
             laissait un cours fantôme dans l'agenda de l'ancien professeur, jusqu'au bout de la
             récurrence — 63 pour une seule professeure au 2026-12-05, jusqu'en mars 2027, pour
             une élève qu'elle n'avait plus. */
          if (visio?.google_event_id && visio.google_event_id !== cree.eventId) {
            const detenteur = await hoteParEmail(visio.organisateur_email)
            const comptes = [hoteSeance, ...(integration ? [integration] : []), ...(detenteur ? [detenteur] : [])]
            /* Dédoublonnés par adresse : le détenteur est très souvent l'un des deux autres, et
               une seconde suppression du même événement par le même compte ne sert à rien. */
            const parAdresse = new Map(comptes.map((compte) => [compte.googleEmail, compte]))
            await Promise.all(
              [...parAdresse.values()].map((compte) => supprimerEvenement(compte, visio.google_event_id!).catch(() => {})),
            )
          }

          const { error } = await serviceClient.from('video_sessions').upsert(
            {
              session_id: seance.id,
              room_ref: cree.lienVisio,
              provider: cree.fournisseur,
              statut: 'planifiee',
              google_event_id: cree.eventId,
              organisateur_email: hoteSeance.googleEmail,
            },
            { onConflict: 'session_id' },
          )
          if (error) {
            echecs.push({ table: 'video_sessions', id: seance.id, raison: error.message })
            continue
          }
          /* Un événement neuf : le lien change toujours, et les participants viennent d'en
             recevoir l'invitation. */
          rapport.push({
            table: 'video_sessions',
            id: seance.id,
            fournisseur: cree.fournisseur,
            change: true,
            calendrier: 'mis a jour',
          })
        } catch (erreur) {
          /* DÉMÉNAGER L'ÉVÉNEMENT PEUT ÉCHOUER ; LA SALLE, ELLE, DOIT QUAND MÊME ÊTRE BONNE.
             Relevé le 2026-12-04 : 24 séances à venir refusaient de basculer, toutes avec la même
             réponse de Google — « Calendar usage limits exceeded ». Elles avaient changé de
             professeur, leur événement vivait encore dans l'agenda du précédent, et le nouveau
             n'ayant aucun compte Google connecté, il fallait recréer l'événement chez
             l'établissement : quota du jour épuisé. La route s'arrêtait là, laissant ces séances
             sur un lien Meet qui coupe au bout de cinq minutes — exactement le défaut qu'elle
             était censée réparer, et une contradiction avec sa propre règle.
             On écrit donc le lien conforme en base de toute façon, puis on tente de le poser sur
             l'événement EXISTANT via le compte qui le porte vraiment (`organisateur_email`) :
             c'est un autre quota que celui de l'établissement, donc souvent disponible, et les
             participants reçoivent alors l'invitation à jour sans que rien n'ait été déplacé.
             `organisateur_email` reste inchangé : le déménagement est toujours dû, et le passage
             suivant le refera quand Google l'acceptera.
             Le lien déjà conforme est RÉUTILISÉ, jamais retiré au sort : sans cela, chaque
             nouveau passage distribuerait une salle différente et condamnerait celle que les
             participants viennent de recevoir. */
          const raison = erreur instanceof Error ? erreur.message : 'Recréation impossible.'
          const lienExistant = visio?.room_ref ?? null
          const reutilisable = Boolean(lienExistant) && conforme(lienExistant, cible)
          const lienDeSecours = reutilisable ? (lienExistant as string) : nouveauLienVisio()
          /* LE FOURNISSEUR SUIT LE LIEN RÉELLEMENT ÉCRIT, JAMAIS LA CIBLE. `nouveauLienVisio()`
             rend toujours une salle Jitsi — un lien Meet ne peut naître que sur un événement
             Calendar, et c'est précisément sa création qui vient d'échouer. Écrire
             `provider: 'google_meet'` sur une adresse Jitsi afficherait « Rejoindre Google Meet »
             sur un bouton qui ouvre Jitsi, et laisserait la séance non conforme à chaque passage
             — chacun retirant au sort une salle neuve, qui condamne celle que les participants
             viennent de recevoir. Le cas n'existait pas tant que la cible était Jitsi pour tous
             les cours (du 2026-12-04 au 2026-12-05) ; il redevient atteignable dès que
             l'individuel repasse sur Meet. */
          const fournisseurEcrit: FournisseurVisio = reutilisable ? cible : 'jitsi'
          const { error } = await serviceClient.from('video_sessions').upsert(
            {
              session_id: seance.id,
              room_ref: lienDeSecours,
              provider: fournisseurEcrit,
              statut: 'planifiee',
              google_event_id: visio?.google_event_id ?? null,
              organisateur_email: visio?.organisateur_email ?? null,
            },
            { onConflict: 'session_id' },
          )
          if (error) {
            echecs.push({ table: 'video_sessions', id: seance.id, raison: `${raison} / ${error.message}` })
            continue
          }
          nonDeplacees.push({ id: seance.id, raison })
          /* L'événement n'est retouché que si le lien a VRAIMENT changé : `sendUpdates=all` fait
             partir une invitation à chaque modification, et reposer un lien identique ne ferait
             que réécrire aux participants pour rien. Un lien inchangé est donc compté comme
             synchronisé — il l'est, par le passage qui l'a posé — et l'écran n'ira pas demander
             à l'admin de prévenir des gens qui ont déjà la bonne adresse. */
          rapport.push({
            table: 'video_sessions',
            id: seance.id,
            fournisseur: fournisseurEcrit,
            /* Salle reprise telle quelle parce que Google a refusé le déménagement : la séance a
               été examinée, rien n'a bougé pour les participants. */
            change: lienDeSecours !== lienExistant,
            calendrier:
              lienDeSecours === lienExistant
                ? 'mis a jour'
                : await poser(
                    await hoteParEmail(visio?.organisateur_email ?? null),
                    visio?.google_event_id ?? null,
                    lienDeSecours,
                  ),
          })
        }
        continue
      }

      /* On arrive ici quand aucun compte Google n'héberge la séance : professeur déconnecté,
         établissement sans intégration. Une salle Jitsi n'en demande pas — elle est tirée au sort
         ici — donc la séance repart avec un lien ouvrable, sans événement d'agenda. C'est tout le
         sens de la panne vue le 2026-12-04 : perdre Calendar ne doit pas faire perdre la salle.
         `upsert` et non `update` : deux séances à venir n'avaient aucune ligne `video_sessions`
         du tout, et un `update` ne les aurait jamais rattrapées. */
      /* L'ANCIEN LIEN EST CAPTURÉ AVANT TOUTE ÉCRITURE : c'est lui qui dit si les participants
         ont quelque chose de nouveau à recevoir. Le relire depuis `visio` après l'upsert
         reviendrait à se demander si le lien qu'on vient d'écrire est le lien qu'on vient
         d'écrire — toujours « non modifié », donc jamais compté. */
      const ancienLien = visio?.room_ref ?? null
      const { lien, fournisseur } = await lienPour(cible, visio?.google_event_id ?? null, hoteSeance, ancienLien)
      if (cible === 'google_meet' && fournisseur === 'jitsi') meetRefuse += 1
      const { error } = await serviceClient.from('video_sessions').upsert(
        {
          session_id: seance.id,
          room_ref: lien,
          provider: fournisseur,
          statut: 'planifiee',
          google_event_id: visio?.google_event_id ?? null,
          organisateur_email: hoteSeance?.googleEmail ?? null,
        },
        { onConflict: 'session_id' },
      )
      if (error) {
        echecs.push({ table: 'video_sessions', id: seance.id, raison: error.message })
        continue
      }
      rapport.push({
        change: lien !== ancienLien,
        table: 'video_sessions',
        id: seance.id,
        fournisseur,
        /* Lien inchangé — Meet refusé et la salle Jitsi reprise telle quelle : rien à reposer sur
           l'événement, et surtout aucune invitation à renvoyer. */
        calendrier:
          lien === ancienLien ? 'mis a jour' : await poser(hoteSeance, visio?.google_event_id ?? null, lien),
      })
    }

    return Response.json({
      ok: echecs.length === 0,
      /* `basculees` = ce qui a VRAIMENT changé de lien, et c'est ce chiffre que l'écran annonce.
         Les réunions examinées sans rien changer sont comptées à part : les additionner
         gonflerait le résultat à chaque passage, et ferait croire à un travail qui n'a pas eu
         lieu. L'appelant garde `rapport` pour le détail. */
      basculees: rapport.filter((r) => r.change).length,
      examinees: rapport.length,
      inchangees: rapport.filter((r) => !r.change).length,
      versMeet: rapport.filter((r) => r.change && r.fournisseur === 'google_meet').length,
      versJitsi: rapport.filter((r) => r.change && r.fournisseur === 'jitsi').length,
      meetRefuse,
      /* Nombre de réunions laissées pour le prochain appel, faute de temps. Zéro = terminé. */
      restant,
      compteGoogleConnecte: Boolean(integration),
      nonDeplacees,
      rapport,
      echecs,
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    /* Le message réel, et non un libellé passe-partout : c'est lui qui aurait dit tout de suite
       que la première tentative butait sur la durée d'exécution, et non sur un refus de Google. */
    return Response.json(
      { error: `Réalignement impossible : ${error instanceof Error ? error.message : 'erreur inconnue'}` },
      { status: 500 },
    )
  }
}

/* Pose le lien sur l'événement Calendar, quand il y en a un : c'est ce qui prévient les
   participants. Une réunion sans événement Google (compte déconnecté au moment de sa création)
   est quand même mise à jour en base — l'application y affichera le bon lien. */
async function poser(
  hote: HoteAgenda | null,
  eventId: string | null,
  lienVisio: string,
): Promise<'mis a jour' | 'non synchronise'> {
  if (!hote || !eventId) return 'non synchronise'
  return modifierEvenementVisio(hote, eventId, { lienVisio })
    .then(() => 'mis a jour' as const)
    .catch(() => 'non synchronise' as const)
}
