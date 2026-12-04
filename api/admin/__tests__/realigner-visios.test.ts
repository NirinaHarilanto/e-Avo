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
  evenementAccessible: async () => false,
  lienMeetDeLEvenement: async () => null,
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

function seance() {
  return {
    id: 'seance-1',
    debut: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    duree_minutes: 60,
    type: 'individuel',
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
    versJitsi: number
    restant: number
    nonDeplacees: { id: string; raison: string }[]
    rapport: { id: string; calendrier: string }[]
    echecs: { id: string; raison: string }[]
  }
}

beforeEach(() => {
  modifications.length = 0
  upserts.length = 0
  creerEvenementVisio.mockClear()
  creationRefusee = true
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
