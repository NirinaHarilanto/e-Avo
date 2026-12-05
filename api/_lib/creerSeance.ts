/// <reference types="node" />
import type { createClient } from '@supabase/supabase-js'
import type { Database } from '../../src/types/database.types.js'
import { creerEvenementVisio, integrationHoteReunion, noterErreurGoogle, noterErreurHote, nouveauLienVisio } from './google.js'
import { avecPartenairesDuo, estBinomeDuo } from './duo.js'
import { titreEvenementCours } from '../../src/lib/visio.js'
import { LABEL_NIVEAU_CLASSE } from '../../src/lib/classesCollectif.js'

type ServiceClient = ReturnType<typeof createClient<Database>>

interface ParamsSeance {
  etablissementId: string
  teacherId: string
  type: 'individuel' | 'collectif'
  debut: string
  dureeMinutes: number
  studentIds: string[]
  /* Vague (promotion) à laquelle rattacher la séance (0069) — toujours renseigné dès que la
     séance vient d'une vague ou d'une de ses classes, y compris quand `cohortClassId` est posé
     (dérivé alors de `cohort_classes.cohort_id` par l'appelant) : la clôture et le décompte
     d'heures collectif (0069/0071) ne regardent que cette colonne. */
  cohortId?: string | null
  /* Classe de niveau au sein de la vague (0074) — présente seulement quand ce sont les inscrits
     de CETTE classe, et elle seule, qui sont dans `studentIds`. */
  cohortClassId?: string | null
  /* Identifiant partagé par toutes les séances d'un même lot (0123) — Planning prévisionnel ou
     récurrence créée depuis l'agenda. `null`/absent pour une séance isolée, créée seule. */
  serieId?: string | null
}

/**
 * Crée une séance + ses inscriptions + sa visioconférence — logique partagée par
 * `api/professeur/planifier-seance.ts` (une séance à la fois),
 * `api/admin/planifier-seances-prevision.ts` et `api/professeur/planifier-seances-prevision.ts`
 * (planning prévisionnel, en boucle). Centralisée ici pour ne jamais désynchroniser ces
 * chemins : `session_enrollments` n'a aucune policy d'insert pour `professeur` (0009), donc ce
 * code tourne toujours derrière service_role.
 */
export async function creerSeanceAvecInscriptions(
  serviceClient: ServiceClient,
  params: ParamsSeance,
): Promise<{ sessionId: string } | { error: string }> {
  /* Les DEUX membres d'un binôme DUO suivent la même séance et y sont donc inscrits tous les deux
     — demande client du 2026-10-11 : « il faut que les deux personnes soient incluses dans la même
     séance ». Jusqu'ici seul le porteur du forfait l'était (0054 : tout vit sur le principal), si
     bien que la séance s'affichait « Individuel · <un seul nom> » et que le second membre ne la
     voyait nulle part comme sienne. Résolu ICI, au seul endroit qui crée des inscriptions : les
     trois routes de planification en héritent sans pouvoir l'oublier.
     Les heures, elles, ne sont décomptées qu'une fois — voir api/professeur/cloturer-seance.ts. */
  const studentIds = await avecPartenairesDuo(serviceClient, params.studentIds)

  /* Un binôme reste un cours INDIVIDUEL : `type` ne distingue que individuel/collectif (0008), et
     c'est lui qui décide du fournisseur de visioconférence — Meet pour l'individuel et le duo,
     Jitsi pour le collectif (règle client du 2026-10-09). Sans ce garde-fou, une séance de duo
     basculait en 'collectif' dès que l'admin sélectionnait les deux membres à la main, et perdait
     son lien Meet au passage. */
  const type = studentIds.length > 1 && (await estBinomeDuo(serviceClient, studentIds)) ? 'individuel' : params.type

  /* Les deux requêtes partent ensemble : la lecture des affectations ne dépend pas de la séance
     créée, seul l'insert des inscriptions a besoin des deux. Les enchaîner coûtait un
     aller-retour réseau de plus à chaque séance — multiplié par le nombre de dates lors d'une
     planification prévisionnelle, qui les crée en boucle. */
  const [creation, { data: affectations }] = await Promise.all([
    serviceClient
      .from('sessions')
      .insert({
        etablissement_id: params.etablissementId,
        teacher_id: params.teacherId,
        type,
        debut: params.debut,
        duree_minutes: params.dureeMinutes,
        statut: 'planifiee',
        cohort_id: params.cohortId ?? null,
        cohort_class_id: params.cohortClassId ?? null,
        serie_id: params.serieId ?? null,
      })
      .select('id')
      .single(),
    serviceClient
      .from('teacher_assignments')
      .select('id, student_id')
      .eq('teacher_id', params.teacherId)
      .in('student_id', studentIds)
      .is('date_fin', null),
  ])

  const { data: session, error: sessionError } = creation
  if (sessionError || !session) {
    return { error: sessionError?.message ?? 'Échec de la création de la séance.' }
  }

  const affectationParEtudiant = new Map((affectations ?? []).map((a) => [a.student_id, a.id]))

  const { error: enrollError } = await serviceClient.from('session_enrollments').insert(
    studentIds.map((studentId) => ({
      session_id: session.id,
      student_id: studentId,
      teacher_assignment_id: affectationParEtudiant.get(studentId) ?? null,
      invitation_statut: 'en_attente' as const,
    })),
  )
  if (enrollError) {
    return { error: enrollError.message }
  }

  await creerVisioconference(serviceClient, {
    sessionId: session.id,
    etablissementId: params.etablissementId,
    teacherId: params.teacherId,
    studentIds,
    debut: params.debut,
    dureeMinutes: params.dureeMinutes,
    type,
    cohortClassId: params.cohortClassId ?? null,
  })

  return { sessionId: session.id }
}

interface ParamsVisio {
  sessionId: string
  etablissementId: string
  teacherId: string
  studentIds: string[]
  debut: string
  dureeMinutes: number
  /* Décide du fournisseur de visioconférence : Google Meet pour l'individuel et le duo, Jitsi
     pour le collectif (règle client du 2026-10-09, voir `FournisseurVisio` dans google.ts). Le
     duo n'est pas un type à part en base — c'est une séance `individuel` à deux inscrits — et
     suit donc naturellement la même branche. */
  type: 'individuel' | 'collectif'
  /* Classe de niveau, pour un cours collectif : c'est elle qui donne le niveau affiché dans le
     titre de l'événement (« HOC - Cours co Intermediate »). */
  cohortClassId?: string | null
}

/**
 * Crée la ligne `video_sessions` de la séance : un vrai lien Google Meet si un compte Google est
 * connecté, sinon le lien interne d'origine.
 *
 * L'événement naît dans l'agenda du PROFESSEUR de la séance dès qu'il a connecté son compte
 * (0107) : c'est lui l'organisateur, c'est son adresse qui invite les élèves, et l'admin n'est donc
 * plus destinataire d'office — exactement la règle client du 2026-10-09, y compris quand c'est
 * l'admin qui a cliqué « planifier ». Voir `integrationHoteReunion`, qui porte le choix de l'hôte
 * et son repli.
 *
 * Aucune erreur Google ne fait échouer la planification : le cours existe, c'est l'essentiel, et
 * l'admin peut générer le lien après coup (`api/admin/generer-lien-visio.ts`). L'incident est
 * conservé dans la colonne `derniere_erreur` de l'hôte concerné, pour être affiché dans son écran.
 */
export async function creerVisioconference(serviceClient: ServiceClient, params: ParamsVisio): Promise<void> {
  /* Les deux lectures partent ensemble : la liste des participants ne dépend pas du compte Google
     connecté. Elle est demandée même quand aucune intégration n'existe — un appel de plus dans ce
     cas, contre un aller-retour économisé dans le cas courant, où elle est toujours nécessaire. */
  const [resultatIntegration, resultatParticipants] = await Promise.allSettled([
    integrationHoteReunion(serviceClient, { organisateurId: params.teacherId, etablissementId: params.etablissementId }),
    emailsParticipants(serviceClient, params.teacherId, params.studentIds, {
      type: params.type,
      cohort_class_id: params.cohortClassId ?? null,
    }),
  ])

  const hote = resultatIntegration.status === 'fulfilled' ? resultatIntegration.value : null
  const participants = resultatParticipants.status === 'fulfilled' ? resultatParticipants.value : null

  /* Un échec de l'une ou l'autre reste tracé, d'où les écrans l'affichent : une séance qui se
     retrouve sans lien ne doit jamais l'être en silence. Noté sur l'établissement quand l'hôte
     n'a pas pu être déterminé — c'est le seul interlocuteur connu à ce stade. */
  const panne = [resultatIntegration, resultatParticipants].find((r) => r.status === 'rejected')
  if (panne?.status === 'rejected') {
    await noterErreurGoogle(serviceClient, params.etablissementId, messageErreur(panne.reason))
  }

  if (hote && participants) {
    try {
      const { eventId, lienVisio, fournisseur } = await creerEvenementVisio(hote, {
        titre: participants.titreCours,
        description: 'Cours planifié depuis Hari Online Club.',
        debut: params.debut,
        dureeMinutes: params.dureeMinutes,
        /* Le professeur est l'organisateur quand c'est son compte qui héberge : l'inviter en plus
           ferait apparaître son adresse deux fois sur la fiche Google. Les élèves, eux, sont
           toujours invités — ce sont eux qui doivent recevoir la convocation. */
        emailsInvites: participants.emails.filter((email) => email !== hote.googleEmail),
        /* RÈGLE D'OR DU CLIENT : Google Meet pour un cours individuel et pour un duo, Jitsi pour
           un cours collectif. Le duo n'est pas un type à part en base — c'est une séance
           `individuel` à deux inscrits — et suit donc la même branche. Voir FournisseurVisio. */
        fournisseur: params.type === 'collectif' ? 'jitsi' : 'google_meet',
      })
      await serviceClient.from('video_sessions').insert({
        session_id: params.sessionId,
        /* Le fournisseur VRAIMENT obtenu, pas celui demandé : `creerEvenementVisio` retombe sur
           Jitsi si Google refuse de créer la visio Meet. */
        provider: fournisseur,
        room_ref: lienVisio,
        statut: 'planifiee',
        google_event_id: eventId,
        /* Quel compte héberge réellement la réunion. Lu par l'admin dans « Séances & visio » pour
           savoir qui organise, et seule trace lisible du choix fait ici. */
        organisateur_email: hote.googleEmail,
      })
      await noterErreurHote(serviceClient, hote, null)
      return
    } catch (error) {
      await noterErreurHote(serviceClient, hote, messageErreur(error))
    }
  }

  /* GOOGLE EST TOMBÉ — LA SÉANCE GARDE QUAND MÊME UN LIEN OUVRABLE. Une salle Jitsi ne demande
     RIEN à Google : son adresse est tirée au sort ici même (`nouveauLienVisio`). Ce qui se perd
     sans Calendar, c'est l'événement d'agenda et l'invitation automatique — pas la salle.

     JITSI MÊME POUR UN COURS INDIVIDUEL, ici et seulement ici : un lien Meet ne peut NAÎTRE que
     sur un événement Calendar, donc sans Google il n'y en a aucun à distribuer. La règle d'or
     n'est pas contredite, elle est momentanément inapplicable — et
     api/admin/realigner-visios.ts repasse la séance sur Meet dès que Google répond de nouveau.

     Jusqu'au 2026-12-04, cet échec écrivait `provider: 'stub'` avec l'identifiant de la séance en
     guise de lien : `estLienReel()` le rejette, donc AUCUN bouton « Rejoindre » n'apparaissait,
     ni pour le professeur ni pour l'élève. 12 séances à venir étaient dans cet état ce jour-là —
     c'est le « les liens Jitsi ne sont pas visibles » signalé par le client. Une panne d'agenda
     ne doit pas coûter le cours lui-même.

     `organisateur_email` reste nul exprès : la réunion n'est hébergée par personne tant qu'aucun
     événement Calendar n'existe. C'est aussi ce qui fait reprendre la ligne par
     api/admin/realigner-visios.ts dès que Google revient — il y pose alors l'événement et
     l'invitation, sans changer le lien que les participants ont déjà. */
  await serviceClient.from('video_sessions').insert({
    session_id: params.sessionId,
    provider: 'jitsi',
    room_ref: nouveauLienVisio(),
    statut: 'planifiee',
  })
}

export function messageErreur(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur Google inconnue.'
}

export async function emailsParticipants(
  serviceClient: ServiceClient,
  teacherId: string,
  studentIds: string[],
  /* La séance elle-même, pour nommer l'événement : son type décide de la forme du titre, et sa
     classe de niveau du mot qui la termine. Facultatif — un appelant qui ne la connaît pas
     obtient le titre individuel, celui de l'écrasante majorité des séances. */
  seance?: { type: 'individuel' | 'collectif' | null; cohort_class_id: string | null } | null,
): Promise<{ emails: string[]; titreCours: string }> {
  /* Les deux membres d'un binôme DUO sont conviés, pas seulement celui qui porte la séance
     (demande client du 2026-10-11 : « pour un DUO, les deux personnes formant le DUO devraient
     être invitées »). Le secondaire n'est inscrit à aucune séance (0054 : tout vit sur le
     principal), donc aucune liste bâtie sur `session_enrollments` ne le contient — il faut le
     résoudre ici. Placé dans CETTE fonction plutôt que chez ses appelants : les quatre chemins
     qui créent ou recréent une réunion (planification, génération de lien, réalignement, reprise
     automatique) passent tous par elle, et aucun ne peut donc l'oublier. */
  const tousLesEleves = await avecPartenairesDuo(serviceClient, studentIds)

  const { data: profils } = await serviceClient
    .from('profiles')
    .select('id, nom, prenom, email')
    .in('id', [teacherId, ...tousLesEleves])

  const professeur = (profils ?? []).find((p) => p.id === teacherId)
  const eleves = tousLesEleves
    .map((id) => (profils ?? []).find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))

  const estCollectif = seance?.type === 'collectif'

  /* Le niveau n'est lu QUE pour un cours collectif : une lecture de plus sur chaque séance
     individuelle — l'écrasante majorité — pour une valeur qui n'entrerait jamais dans le titre. */
  let niveauClasse: string | null = null
  if (estCollectif && seance?.cohort_class_id) {
    const { data: classe } = await serviceClient
      .from('cohort_classes')
      .select('niveau')
      .eq('id', seance.cohort_class_id)
      .maybeSingle()
    /* Repli sur la valeur brute : `pre_advanced` existe encore dans l'enum Postgres (0139) alors
       que `LABEL_NIVEAU_CLASSE` ne porte plus que les trois niveaux retenus. Mieux vaut un titre
       qui dit `pre_advanced` qu'un titre qui dit `undefined`. */
    niveauClasse = classe ? (LABEL_NIVEAU_CLASSE[classe.niveau] ?? classe.niveau) : null
  }

  return {
    emails: [professeur?.email, ...eleves.map((e) => e.email)].filter((e): e is string => Boolean(e)),
    /* Format fixé par le client le 2026-11-04 — voir `titreEvenementCours`. Le nom du
       professeur en sort : c'est SON agenda, il sait qu'il est le professeur, et chaque mot
       gagné compte sur la seule ligne que Google Agenda accorde au titre. */
    titreCours: titreEvenementCours({
      estCollectif,
      eleves,
      niveauClasse,
    }),
  }
}
