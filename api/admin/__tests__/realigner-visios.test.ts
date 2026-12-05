import { beforeEach, describe, expect, it, vi } from 'vitest'

/* UN QUOTA GOOGLE ÉPUISÉ NE DOIT PAS LAISSER UNE SÉANCE SUR UN LIEN MORT.
 *
 * Relevé en production le 2026-12-04, à la fin de la bascule générale vers Jitsi : 265 des 289
 * réunions à venir étaient passées, 24 refusaient obstinément, et toutes avec la même réponse de
 * Google — « Calendar usage limits exceeded ».
 *
 * Leur point commun : elles avaient changé de professeur. Leur événement vivait encore dans
 * l'agenda du précédent (`organisateur_email`), et le nouveau n'ayant aucun compte Google
 * connecté, l'hôte attendu retombait sur l'établissement — il fallait donc RECRÉER l'événement
 * là-bas. Vingt-trois créations d'un coup sur le même compte : quota du jour épuisé.
 *
 * La route s'arrêtait là. Les 24 séances restaient sur leur lien Google Meet, celui-là même qui
 * coupe au bout de cinq minutes chez un élève sans compte Google — exactement le défaut que ce
 * réalignement était censé réparer, et la négation de sa propre règle (« perdre Calendar ne doit
 * jamais coûter la salle »).
 *
 * Ce fichier garde les deux moitiés du repli : la salle conforme est écrite en base quoi qu'il
 * arrive, et elle est posée sur l'événement EXISTANT via le compte qui le porte vraiment, seul
 * habilité à y toucher — donc les participants sont prévenus sans que rien n'ait été déplacé. */

const QUOTA = 'Calendar usage limits exceeded.'
const DOMAINE = 'https://visio.test'

const HOTE_ETABLISSEMENT = {
  type: 'etablissement' as const,
  etablissementId: 'etab-1',
  accessToken: 'jeton-etab',
  googleEmail: 'admin@harionlineclub.com',
}
const HOTE_ANCIEN_PROFESSEUR = {
  profileId: 'prof-fanry',
  accessToken: 'jeton-fanry',
  googleEmail: 'fanry@gmail.com',
  peutEcrire: true,
}

const modifications: { eventId: string; jeton: string; lienVisio?: string }[] = []
let creationRefusee = true
const creerEvenementVisio = vi.fn(async () => {
  if (creationRefusee) throw new Error(QUOTA)
  return { eventId: 'event-neuf', lienVisio: `${DOMAINE}/hocneuf`, fournisseur: 'jitsi' as const }
})

/* Par défaut l'événement n'est plus atteignable et Google ne rend aucun lien Meet : c'est l'état
   des 24 séances de l'incident de quota, celles qui avaient changé de professeur. Les deux tests
   de la fin les remettent à l'état courant — événement en place, Meet accordé — pour vérifier la
   règle d'or elle-même. */
let evenementEstAccessible = false
let lienMeetObtenu: string | null = null

let compteur = 0
/* L'hôte ATTENDU de la séance. Par défaut l'établissement, parce que le professeur de ces 24
   séances n'avait aucun compte Google connecté — c'est le repli de `integrationHoteReunion`. */
let hoteAttendu: { type: 'etablissement' | 'professeur'; googleEmail: string; accessToken: string } =
  HOTE_ETABLISSEMENT

vi.mock('../../_lib/google.js', () => ({
  domaineVisio: () => DOMAINE,
  nouveauLienVisio: () => `${DOMAINE}/hocsalle${(compteur += 1)}`,
  integrationDeLEtablissement: async () => HOTE_ETABLISSEMENT,
  integrationHoteReunion: async () => hoteAttendu,
  /* Le compte qui porte réellement l'événement, retrouvé depuis `organisateur_email`. */
  integrationPersonnelleDeLaPersonne: async (_client: unknown, profileId: string) =>
    profileId === HOTE_ANCIEN_PROFESSEUR.profileId ? HOTE_ANCIEN_PROFESSEUR : null,
  evenementAccessible: async () => evenementEstAccessible,
  lienMeetDeLEvenement: async () => lienMeetObtenu,
  creerEvenementVisio: (...args: unknown[]) => creerEvenementVisio(...(args as [])),
  modifierEvenementVisio: async (
    hote: { accessToken: string },
    eventId: string,
    params: { lienVisio?: string },
  ) => {
    modifications.push({ eventId, jeton: hote.accessToken, lienVisio: params.lienVisio })
  },
  supprimerEvenement: async () => {},
}))

vi.mock('../../_lib/creerSeance.js', () => ({
  emailsParticipants: async () => ({ emails: ['eleve@exemple.test'], titreCours: 'HOC - Test' }),
}))

interface Ligne {
  [cle: string]: unknown
}

let base: Record<string, Ligne[]> = {}
const upserts: Ligne[] = []

vi.mock('../../_lib/adminAuth.js', () => ({
  AdminAuthError: class extends Error {
    status = 401
  },
  requireAdmin: async () => ({ serviceClient: clientFactice(), etablissementId: 'etab-1' }),
}))

/* Faux client taillé pour cette route : des filtres d'égalité, un `order().range()` pour la
   lecture paginée de `video_sessions`, et un `upsert` qui note ce qui est réellement écrit. */
function clientFactice() {
  return {
    from(table: string) {
      const tests: ((l: Ligne) => boolean)[] = []
      const resultat = () => (base[table] ?? []).filter((l) => tests.every((t) => t(l)))
      const chainon = {
        select: () => chainon,
        eq: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] === valeur)
          return chainon
        },
        not: () => chainon,
        gte: () => chainon,
        order: () => chainon,
        range: (debut: number, fin: number) =>
          Promise.resolve({ data: resultat().slice(debut, fin + 1), error: null }),
        maybeSingle: () => Promise.resolve({ data: resultat()[0] ?? null, error: null }),
        update: () => chainon,
        then: (onF: (v: { data: Ligne[]; error: null }) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve({ data: resultat(), error: null }).then(onF, onR),
      }
      return {
        ...chainon,
        upsert: async (valeurs: Ligne) => {
          upserts.push({ table, ...valeurs })
          const existante = (base[table] ?? []).find((l) => l.session_id === valeurs.session_id)
          if (existante) Object.assign(existante, valeurs)
          else (base[table] ??= []).push({ ...valeurs })
          return { error: null }
        },
      }
    },
  }
}

const { default: handler } = await import('../realigner-visios.js')

/* COLLECTIF : c'est le type que la règle d'or vise sur Jitsi, donc celui dont un lien Google Meet
   résiduel déclenche la reprise que ces tests exercent. L'incident de quota du 2026-12-04 ne
   dépendait pas du type — il portait sur des séances ayant changé de professeur — mais il faut
   bien une séance NON CONFORME pour l'atteindre, et depuis le 2026-12-05 un cours individuel sur
   Meet est, lui, parfaitement conforme. */
function seance() {
  return {
    id: 'seance-1',
    debut: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    duree_minutes: 60,
    type: 'collectif',
    statut: 'planifiee',
    teacher_id: 'prof-rado',
    cohort_class_id: null,
    etablissement_id: 'etab-1',
  }
}

/* Une séance dont la salle Jitsi a DÉJÀ été posée par un passage précédent, l'événement étant
   resté dans l'agenda de l'ancien professeur. */
function salleDejaDonnee() {
  return {
    session_id: 'seance-1',
    provider: 'jitsi',
    room_ref: `${DOMAINE}/hocdejadonnee`,
    google_event_id: 'event-ancien',
    organisateur_email: 'fanry@gmail.com',
  }
}

async function appeler() {
  const reponse = await handler(new Request('https://hoc.test/api/admin/realigner-visios', { method: 'POST' }))
  return (await reponse.json()) as {
    basculees: number
    examinees: number
    inchangees: number
    versMeet: number
    versJitsi: number
    meetRefuse: number
    restant: number
    nonDeplacees: { id: string; raison: string }[]
    rapport: { id: string; calendrier: string; change: boolean }[]
    echecs: { id: string; raison: string }[]
  }
}

beforeEach(() => {
  modifications.length = 0
  upserts.length = 0
  creerEvenementVisio.mockClear()
  creationRefusee = true
  evenementEstAccessible = false
  lienMeetObtenu = null
  compteur = 0
  hoteAttendu = HOTE_ETABLISSEMENT
  base = {
    sessions: [seance()],
    video_sessions: [
      {
        session_id: 'seance-1',
        provider: 'google_meet',
        room_ref: 'https://meet.google.com/abc-defg-hij',
        google_event_id: 'event-ancien',
        organisateur_email: 'fanry@gmail.com',
      },
    ],
    rendez_vous: [],
    evenements_admin: [],
    creneaux_test_positionnement: [],
    session_enrollments: [],
    google_integrations_personnelles: [{ profile_id: 'prof-fanry', google_email: 'fanry@gmail.com' }],
  }
})

describe('realigner-visios — Google refuse de recréer l’événement', () => {
  it('écrit quand même la salle Jitsi en base, au lieu de laisser le lien Meet mort', async () => {
    const corps = await appeler()

    expect(creerEvenementVisio).toHaveBeenCalled()
    expect(corps.echecs).toEqual([])
    expect(corps.basculees).toBe(1)
    expect(corps.versJitsi).toBe(1)

    const ecrit = upserts.at(-1)
    expect(ecrit?.provider).toBe('jitsi')
    expect(String(ecrit?.room_ref).startsWith(DOMAINE)).toBe(true)
  })

  it('pose le nouveau lien sur l’événement existant, avec le jeton du compte qui le porte', async () => {
    const corps = await appeler()

    /* Le jeton de l'établissement n'ouvre pas l'agenda d'un professeur : viser le bon compte est
       la seule façon que les participants soient prévenus. */
    expect(modifications).toHaveLength(1)
    expect(modifications[0].jeton).toBe('jeton-fanry')
    expect(modifications[0].eventId).toBe('event-ancien')
    expect(modifications[0].lienVisio).toBe(upserts.at(-1)?.room_ref)
    expect(corps.rapport[0].calendrier).toBe('mis a jour')
  })

  it('signale le déménagement resté à faire, sans le compter comme un échec', async () => {
    const corps = await appeler()

    expect(corps.nonDeplacees).toEqual([{ id: 'seance-1', raison: QUOTA }])
    /* `organisateur_email` reste celui de l'ancien agenda : le déménagement est toujours dû, et
       le passage suivant le refera quand Google l'acceptera. */
    expect(upserts.at(-1)?.organisateur_email).toBe('fanry@gmail.com')
  })

  it('laisse tranquille une séance déjà conforme dont l’hôte attendu est le seul repli', async () => {
    /* LE RÉALIGNEMENT DOIT POUVOIR S'ARRÊTER. L'établissement n'est que le repli de l'hôte quand
       le professeur n'a rien connecté : exiger qu'il POSSÈDE l'événement rendait ces séances
       éternellement non conformes, et chaque passage les reprenait pour rien. */
    base.video_sessions = [salleDejaDonnee()]

    const corps = await appeler()

    expect(creerEvenementVisio).not.toHaveBeenCalled()
    expect(upserts).toEqual([])
    expect(modifications).toEqual([])
    expect(corps.basculees).toBe(0)
    expect(corps.restant).toBe(0)
  })

  it('réutilise la salle déjà donnée et ne renotifie personne quand le déménagement reste dû', async () => {
    /* Là le déménagement a un vrai destinataire : le professeur de la séance a désormais son
       propre agenda (0107), l'événement vit encore ailleurs. La séance est donc reprise — mais
       sans retirer au sort une salle neuve, ce qui condamnerait celle que les participants
       viennent de recevoir, et sans réécrire l'événement, ce qui leur renverrait une invitation
       identique. */
    hoteAttendu = { type: 'professeur', googleEmail: 'rado@gmail.com', accessToken: 'jeton-rado' }
    base.video_sessions = [salleDejaDonnee()]

    const corps = await appeler()

    expect(creerEvenementVisio).toHaveBeenCalled()
    expect(upserts.at(-1)?.room_ref).toBe(`${DOMAINE}/hocdejadonnee`)
    expect(modifications).toEqual([])
    expect(corps.nonDeplacees).toEqual([{ id: 'seance-1', raison: QUOTA }])
  })

  it('déménage normalement l’événement dès que Google l’accepte de nouveau', async () => {
    creationRefusee = false

    const corps = await appeler()

    expect(corps.nonDeplacees).toEqual([])
    expect(upserts.at(-1)?.google_event_id).toBe('event-neuf')
    expect(upserts.at(-1)?.organisateur_email).toBe('admin@harionlineclub.com')
  })
})

/* LA RÈGLE D'OR, DU CÔTÉ DU RATTRAPAGE. C'est cette route qui a fait passer 279 cours individuels
 * à venir sur Jitsi le 2026-12-04, et c'est elle qui doit les ramener. Le fournisseur visé suit le
 * TYPE DE COURS — voir aussi api/_lib/__tests__/regleFournisseurVisio.test.ts, pour la création. */
describe('realigner-visios — le fournisseur visé suit le type de cours', () => {
  it('ramène un cours individuel sur Google Meet et laisse le collectif sur Jitsi', async () => {
    /* L'état réel au 2026-12-05 : l'événement est en place dans l'agenda du bon hôte, et Google
       accorde le Meet qu'on lui demande d'y attacher. */
    evenementEstAccessible = true
    lienMeetObtenu = 'https://meet.google.com/neu-fabc-xyz'
    base.sessions = [
      { ...seance(), id: 'cours-individuel', type: 'individuel' },
      { ...seance(), id: 'cours-collectif', type: 'collectif' },
    ]
    base.video_sessions = [
      {
        session_id: 'cours-individuel',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hocindividuel`,
        google_event_id: 'event-individuel',
        organisateur_email: 'admin@harionlineclub.com',
      },
      {
        session_id: 'cours-collectif',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hoccollectif`,
        google_event_id: 'event-collectif',
        organisateur_email: 'admin@harionlineclub.com',
      },
    ]

    const corps = await appeler()

    /* Le collectif est DÉJÀ conforme : il ne doit pas être touché, sinon chaque passage
       redistribuerait une salle neuve à des participants qui ont déjà la bonne. */
    expect(upserts.map((u) => u.session_id)).toEqual(['cours-individuel'])
    expect(upserts[0].provider).toBe('google_meet')
    expect(upserts[0].room_ref).toBe('https://meet.google.com/neu-fabc-xyz')
    expect(corps.versMeet).toBe(1)
    expect(corps.versJitsi).toBe(0)
    /* L'événement n'est pas recréé : le Meet est attaché à celui qui existe déjà. */
    expect(creerEvenementVisio).not.toHaveBeenCalled()
    expect(upserts[0].google_event_id).toBe('event-individuel')
  })

  it('n’annonce jamais Google Meet sur une adresse Jitsi quand la recréation échoue', async () => {
    /* Un cours individuel visé sur Meet, dont l'événement doit être recréé chez un autre hôte —
       et Google refuse, quota épuisé. Le lien de secours est forcément une salle Jitsi : un lien
       Meet ne peut naître que sur un événement Calendar. Annoncer « google_meet » par-dessus
       afficherait « Rejoindre Google Meet » sur un bouton qui ouvre Jitsi, et laisserait la séance
       non conforme à chaque passage — chacun retirant au sort une salle de plus, qui condamne
       celle que les participants viennent de recevoir. */
    base.sessions = [{ ...seance(), type: 'individuel' }]
    base.video_sessions = [
      {
        session_id: 'seance-1',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hocancienne`,
        google_event_id: 'event-ancien',
        organisateur_email: 'fanry@gmail.com',
      },
    ]
    hoteAttendu = { type: 'professeur', googleEmail: 'rado@gmail.com', accessToken: 'jeton-rado' }

    const corps = await appeler()

    const ecrit = upserts.at(-1)
    expect(ecrit?.provider).toBe('jitsi')
    expect(String(ecrit?.room_ref).startsWith(DOMAINE)).toBe(true)
    expect(corps.nonDeplacees).toEqual([{ id: 'seance-1', raison: QUOTA }])
    expect(corps.versMeet).toBe(0)
    expect(corps.versJitsi).toBe(1)
  })

  /* QUOTA GOOGLE ÉPUISÉ : ON GARDE LA SALLE, ON NE LA RETIRE PAS AU SORT.
   *
   * Relevé en production le 2026-12-05 : le quota Calendar de plusieurs comptes de professeurs
   * était épuisé, Google refusait d'attacher un Meet, et le repli tirait alors une salle Jitsi
   * NEUVE — condamnant celle que les participants venaient de recevoir, et leur renvoyant une
   * invitation. À chaque passage, puisque la séance reste non conforme tant que Meet refuse : 279
   * salles redistribuées par relance. */
  it('garde la salle Jitsi déjà distribuée quand Google refuse d’attacher le Meet', async () => {
    evenementEstAccessible = true
    lienMeetObtenu = null // Google refuse : quota épuisé
    base.sessions = [{ ...seance(), type: 'individuel' }]
    base.video_sessions = [
      {
        session_id: 'seance-1',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hocdejadistribuee`,
        google_event_id: 'event-en-place',
        organisateur_email: 'admin@harionlineclub.com',
      },
    ]

    const corps = await appeler()

    /* La salle est reprise telle quelle, et le fournisseur dit la vérité : Jitsi. */
    expect(upserts.at(-1)?.room_ref).toBe(`${DOMAINE}/hocdejadistribuee`)
    expect(upserts.at(-1)?.provider).toBe('jitsi')
    /* AUCUNE réécriture de l'événement, donc aucune invitation renvoyée pour rien. */
    expect(modifications).toEqual([])
    /* Et le refus est COMPTÉ : sans lui, l'écran annonçait « mise à jour » un travail non fait. */
    expect(corps.meetRefuse).toBe(1)
    expect(corps.versMeet).toBe(0)
    /* NI COMPTÉE COMME BASCULÉE : son lien n'a pas changé. Voir le test suivant. */
    expect(corps.basculees).toBe(0)
    expect(corps.versJitsi).toBe(0)
  })

  /* UNE RÉUNION EXAMINÉE N'EST PAS UNE RÉUNION BASCULÉE.
   *
   * Relevé le 2026-12-05 en reprenant la bascule : la route annonçait « 195 réunions mises à
   * jour, 151 vers Jitsi » alors que ces 151 étaient DÉJÀ sur Jitsi et gardaient leur salle. Elles
   * étaient reprises à chaque passage — le quota Google refusant leur déménagement — et chaque
   * passage les recomptait. L'admin, qui venait de demander Google Meet, lisait donc une
   * rétrogradation massive là où rien n'avait bougé, et un total qui gonflait sans fin : 714
   * « mises à jour » pour 356 séances existantes.
   *
   * La boucle de l'écran s'arrête sur `basculees === 0`, ce qui en dépend directement : sans la
   * distinction, elle tournait jusqu'à sa limite de 60 tours en croyant progresser. */
  it('ne compte pas comme basculée une réunion dont le lien n’a pas changé', async () => {
    evenementEstAccessible = true
    lienMeetObtenu = null
    base.sessions = [
      { ...seance(), id: 'deja-jitsi', type: 'collectif' },
      { ...seance(), id: 'bloquee', type: 'individuel' },
    ]
    base.video_sessions = [
      /* Collectif déjà conforme : jamais repris, donc absent du rapport. */
      {
        session_id: 'deja-jitsi',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hocconforme`,
        google_event_id: 'event-co',
        organisateur_email: 'admin@harionlineclub.com',
      },
      /* Individuel visé sur Meet, que Google refuse : examiné, salle reprise, rien de changé. */
      {
        session_id: 'bloquee',
        provider: 'jitsi',
        room_ref: `${DOMAINE}/hocbloquee`,
        google_event_id: 'event-bloquee',
        organisateur_email: 'admin@harionlineclub.com',
      },
    ]

    const corps = await appeler()

    expect(corps.basculees).toBe(0)
    expect(corps.examinees).toBe(1)
    expect(corps.inchangees).toBe(1)
    expect(corps.versMeet).toBe(0)
    expect(corps.versJitsi).toBe(0)
  })
})
