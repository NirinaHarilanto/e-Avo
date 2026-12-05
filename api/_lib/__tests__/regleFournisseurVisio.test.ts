import { beforeEach, describe, expect, it, vi } from 'vitest'

/* LA RÈGLE D'OR DU FOURNISSEUR DE VISIOCONFÉRENCE, verrouillée ici parce qu'elle a déjà été
 * perdue DEUX FOIS : Google Meet pour un cours individuel et pour un duo, Jitsi pour un cours
 * collectif.
 *
 * Le 2026-10-07, puis de nouveau le 2026-12-04, le code est passé à « tout Jitsi ». Chaque fois
 * pour une raison locale défendable — l'établissement vivait alors sur un Gmail gratuit, puis
 * l'hôte d'un cours est devenu le Gmail personnel de son professeur (0107) — et chaque fois sans
 * que la règle du client, elle, ait changé. Le 2026-12-05, une professeure a signalé que TOUS ses
 * cours individuels étaient devenus des liens Jitsi : 279 séances à venir.
 *
 * RIEN NE RETENAIT CETTE RÈGLE. Aucun test ne la vérifiait, les deux bascules sont passées vertes,
 * et le commentaire d'en-tête de `src/lib/visio.ts` annonçait Jitsi comme « le fournisseur
 * actuel » depuis octobre alors que le code gardait Meet. C'est ce que ce fichier répare : la
 * règle est désormais une assertion, pas une intention écrite en commentaire. */

const appels: { fournisseur?: string; emailsInvites?: string[] }[] = []
const inserts: Record<string, unknown>[] = []

const HOTE = {
  type: 'professeur' as const,
  profileId: 'prof-1',
  accessToken: 'jeton-prof',
  googleEmail: 'prof@gmail.com',
}

const LIEN_MEET = 'https://meet.google.com/abc-defg-hij'
const LIEN_JITSI = 'https://visio.test/hocsalledetest'

vi.mock('../google.js', async () => {
  const reel = await vi.importActual<typeof import('../google.js')>('../google.js')
  return {
    ...reel,
    integrationHoteReunion: vi.fn(async () => HOTE),
    /* On note le fournisseur DEMANDÉ : c'est lui que la règle décide. Le repli de Google vers
       Jitsi quand il refuse de créer la visio Meet est couvert par visioSansGoogle.test.ts. */
    creerEvenementVisio: vi.fn(async (_hote: unknown, params: { fournisseur?: string; emailsInvites?: string[] }) => {
      appels.push({ fournisseur: params.fournisseur, emailsInvites: params.emailsInvites })
      return {
        eventId: 'event-1',
        lienVisio: params.fournisseur === 'google_meet' ? LIEN_MEET : LIEN_JITSI,
        fournisseur: params.fournisseur,
      }
    }),
    noterErreurGoogle: vi.fn(async () => {}),
    noterErreurHote: vi.fn(async () => {}),
  }
})

interface Ligne {
  [cle: string]: unknown
}

const PROFILS: Ligne[] = [
  { id: 'prof-1', prenom: 'Nirina', nom: 'RAKOTONJANAHARY', email: 'prof@gmail.com', status: 'active', duo_partenaire_id: null },
  { id: 'eleve-1', prenom: 'Aina', nom: 'NOELIARIVELO', email: 'aina@gmail.com', status: 'active', duo_partenaire_id: null },
  { id: 'eleve-2', prenom: 'Aina', nom: 'SAHY', email: 'sahy@yahoo.fr', status: 'active', duo_partenaire_id: null },
]

/* Faux client minimal mais qui HONORE `in`, `eq` et `neq` : `emailsParticipants` résout de vrais
   profils (il passe par `avecPartenairesDuo`), et sans ces filtres chaque requête renverrait tous
   les profils — le professeur se retrouverait compté parmi ses propres élèves. */
function clientFactice() {
  return {
    from(table: string) {
      const tests: ((l: Ligne) => boolean)[] = []
      const source = () => (table === 'profiles' ? PROFILS : [])
      const resultat = () => source().filter((l) => tests.every((t) => t(l)))
      const chainon = {
        select: () => chainon,
        in: (colonne: string, valeurs: unknown[]) => {
          tests.push((l) => valeurs.includes(l[colonne]))
          return chainon
        },
        eq: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] === valeur)
          return chainon
        },
        neq: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] !== valeur)
          return chainon
        },
        is: () => chainon,
        order: () => chainon,
        maybeSingle: () => Promise.resolve({ data: resultat()[0] ?? null, error: null }),
        insert: async (valeurs: Ligne) => {
          inserts.push({ table, ...valeurs })
          return { error: null }
        },
        then: (onF: (v: { data: Ligne[]; error: null }) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve({ data: resultat(), error: null }).then(onF, onR),
      }
      return chainon
    },
  }
}

const { creerVisioconference } = await import('../creerSeance.js')

async function creer(params: { type: 'individuel' | 'collectif'; studentIds: string[] }) {
  await creerVisioconference(clientFactice() as never, {
    sessionId: 'seance-1',
    etablissementId: 'etab-1',
    teacherId: 'prof-1',
    studentIds: params.studentIds,
    debut: '2026-12-10T07:00:00.000Z',
    dureeMinutes: 60,
    type: params.type,
  })
  return inserts.find((i) => i.table === 'video_sessions')
}

beforeEach(() => {
  appels.length = 0
  inserts.length = 0
})

describe('Fournisseur de visio d’une séance de cours', () => {
  it('cours individuel → Google Meet', async () => {
    const ligne = await creer({ type: 'individuel', studentIds: ['eleve-1'] })

    expect(appels.at(-1)?.fournisseur).toBe('google_meet')
    expect(ligne?.provider).toBe('google_meet')
    expect(ligne?.room_ref).toBe(LIEN_MEET)
  })

  /* Un binôme DUO n'est PAS un type à part en base : c'est une séance `individuel` à deux
     inscrits (0054), et elle suit donc la même branche. C'est exactement ce que le client
     demande — « pour les cours individuel et DUO ». */
  it('duo → Google Meet aussi, comme tout cours de type individuel', async () => {
    const ligne = await creer({ type: 'individuel', studentIds: ['eleve-1', 'eleve-2'] })

    expect(appels.at(-1)?.fournisseur).toBe('google_meet')
    expect(ligne?.provider).toBe('google_meet')
    /* Les deux membres du binôme sont conviés, pas seulement le porteur du forfait. */
    expect(appels.at(-1)?.emailsInvites).toEqual(['aina@gmail.com', 'sahy@yahoo.fr'])
  })

  it('cours collectif → Jitsi, qui n’exige aucun compte de ses participants', async () => {
    const ligne = await creer({ type: 'collectif', studentIds: ['eleve-1', 'eleve-2'] })

    expect(appels.at(-1)?.fournisseur).toBe('jitsi')
    expect(ligne?.provider).toBe('jitsi')
    expect(ligne?.room_ref).toBe(LIEN_JITSI)
  })

  /* L'organisateur ne s'invite pas lui-même : son adresse apparaîtrait deux fois sur la fiche
     Google. Vérifié ici parce que c'est le même appel qui porte le fournisseur. */
  it('n’invite pas l’hôte à sa propre réunion', async () => {
    await creer({ type: 'individuel', studentIds: ['eleve-1'] })

    expect(appels.at(-1)?.emailsInvites).not.toContain(HOTE.googleEmail)
  })
})
