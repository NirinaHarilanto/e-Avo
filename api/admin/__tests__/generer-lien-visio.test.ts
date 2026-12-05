import { beforeEach, describe, expect, it, vi } from 'vitest'

/* SECOURS DE QUOTA : générer le lien depuis le compte de l'ÉTABLISSEMENT quand celui du
 * professeur refuse.
 *
 * Le quota d'écriture Google Calendar est journalier et PAR COMPTE. Le 2026-12-05, le compte
 * d'une professeure répondait « Calendar usage limits exceeded » depuis la veille : ses deux
 * cours du jour n'avaient aucun événement d'agenda et se seraient donnés sur un lien Jitsi, donc
 * contre la règle d'or (Meet pour l'individuel). Demande du client : passer par l'admin comme
 * organisatrice, pour ces cours-là.
 *
 * Ce que ces tests figent : le choix est EXPLICITE (`organisateur: 'etablissement'`), l'hôte par
 * défaut reste le professeur (0107), le professeur reste invité à sa propre réunion, et la règle
 * d'or du fournisseur ne dépend jamais de qui héberge. */

const QUOTA = 'Calendar usage limits exceeded.'

const HOTE_PROFESSEUR = {
  type: 'professeur' as const,
  profileId: 'prof-manda',
  accessToken: 'jeton-manda',
  googleEmail: 'manda@harionlineclub.com',
}
const ETABLISSEMENT = {
  etablissementId: 'etab-1',
  accessToken: 'jeton-etab',
  googleEmail: 'admin@harionlineclub.com',
}

const creations: { jeton: string; fournisseur: string; invites: string[] }[] = []
const suppressions: { jeton: string; eventId: string }[] = []
/* Le compte du professeur refuse, celui de l'établissement accepte : exactement l'état du
   2026-12-05. */
let comptesRefusants: string[] = [HOTE_PROFESSEUR.accessToken]
let typeSeance = 'individuel'

vi.mock('../../_lib/google.js', () => ({
  integrationHoteReunion: async () => HOTE_PROFESSEUR,
  integrationDeLEtablissement: async () => ETABLISSEMENT,
  integrationDetentriceDeLEvenement: async () => null,
  creerEvenementVisio: async (
    hote: { accessToken: string },
    params: { fournisseur: string; emailsInvites: string[] },
  ) => {
    if (comptesRefusants.includes(hote.accessToken)) throw new Error(QUOTA)
    creations.push({ jeton: hote.accessToken, fournisseur: params.fournisseur, invites: params.emailsInvites })
    return {
      eventId: 'event-neuf',
      lienVisio: params.fournisseur === 'google_meet' ? 'https://meet.google.com/abc-defg-hij' : 'https://visio.test/hoc',
      fournisseur: params.fournisseur,
    }
  },
  supprimerEvenement: async (hote: { accessToken: string }, eventId: string) => {
    suppressions.push({ jeton: hote.accessToken, eventId })
  },
  noterErreurHote: async () => {},
}))

vi.mock('../../_lib/creerSeance.js', () => ({
  emailsParticipants: async () => ({
    emails: ['manda@harionlineclub.com', 'eleve@gmail.com'],
    titreCours: 'HOC - Nomena A.',
  }),
  messageErreur: (e: unknown) => (e instanceof Error ? e.message : 'erreur'),
}))

const upserts: Record<string, unknown>[] = []

vi.mock('../../_lib/adminAuth.js', () => ({
  AdminAuthError: class extends Error {
    status = 401
  },
  requireAdmin: async () => ({ serviceClient: clientFactice(), etablissementId: 'etab-1' }),
}))

function clientFactice() {
  return {
    from(table: string) {
      const chainon = {
        select: () => chainon,
        eq: () => chainon,
        single: () =>
          Promise.resolve({
            data: {
              id: 'seance-1',
              teacher_id: HOTE_PROFESSEUR.profileId,
              debut: '2026-12-05T12:00:00.000Z',
              duree_minutes: 60,
              statut: 'planifiee',
              etablissement_id: 'etab-1',
              type: typeSeance,
              cohort_class_id: null,
            },
            error: null,
          }),
        maybeSingle: () =>
          Promise.resolve({
            data:
              table === 'video_sessions'
                ? { google_event_id: 'evt-ancien', organisateur_email: 'manda@harionlineclub.com' }
                : null,
            error: null,
          }),
        upsert: async (valeurs: Record<string, unknown>) => {
          upserts.push({ table, ...valeurs })
          return { error: null }
        },
        then: (onF: (v: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: [{ student_id: 'eleve-1' }], error: null }).then(onF),
      }
      return chainon
    },
  }
}

const { default: handler } = await import('../generer-lien-visio.js')

const appel = (corps: Record<string, unknown>) =>
  handler(
    new Request('https://hoc.test/api/admin/generer-lien-visio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corps),
    }),
  )

beforeEach(() => {
  creations.length = 0
  suppressions.length = 0
  upserts.length = 0
  comptesRefusants = [HOTE_PROFESSEUR.accessToken]
  typeSeance = 'individuel'
})

describe('generer-lien-visio', () => {
  it('vise le professeur par défaut, et remonte le refus de Google sans se replier en silence', async () => {
    const reponse = await appel({ sessionId: 'seance-1' })

    expect(reponse.status).toBe(502)
    expect(((await reponse.json()) as { error: string }).error).toBe(QUOTA)
    /* Le repli vers l'établissement doit rester un choix de l'admin : un repli automatique
       changerait l'organisateur de la réunion sans que personne ne l'ait demandé. */
    expect(creations).toEqual([])
  })

  it('génère depuis le compte de l’établissement quand l’admin le demande', async () => {
    const reponse = await appel({ sessionId: 'seance-1', organisateur: 'etablissement' })

    expect(reponse.status).toBe(200)
    expect(((await reponse.json()) as { lienMeet: string }).lienMeet).toContain('meet.google.com')
    expect(creations).toHaveLength(1)
    expect(creations[0].jeton).toBe(ETABLISSEMENT.accessToken)
    expect(upserts[0]).toMatchObject({
      provider: 'google_meet',
      organisateur_email: ETABLISSEMENT.googleEmail,
    })
  })

  it('invite le professeur à sa propre réunion quand c’est l’établissement qui l’héberge', async () => {
    await appel({ sessionId: 'seance-1', organisateur: 'etablissement' })

    /* L'organisateur ne s'invite pas lui-même, mais le professeur n'est plus l'organisateur :
       sans son adresse dans les invités, il n'aurait rien dans son agenda — c'est-à-dire
       exactement le défaut qu'on répare. */
    expect(creations[0].invites).toContain('manda@harionlineclub.com')
    expect(creations[0].invites).not.toContain(ETABLISSEMENT.googleEmail)
  })

  it('garde la règle d’or : un collectif reste sur Jitsi même hébergé par l’établissement', async () => {
    typeSeance = 'collectif'

    await appel({ sessionId: 'seance-1', organisateur: 'etablissement' })

    expect(creations[0].fournisseur).toBe('jitsi')
  })

  it('retire l’ancien événement des agendas, celui du détenteur compris', async () => {
    await appel({ sessionId: 'seance-1', organisateur: 'etablissement' })

    /* Chaque jeton n'ouvre que son propre agenda : tenter les deux ne touche jamais celui d'un
       tiers, et sans cela l'ancienne réunion resterait affichée à côté de la nouvelle. */
    expect(suppressions.map((s) => s.jeton).sort()).toEqual([ETABLISSEMENT.accessToken])
    expect(suppressions.every((s) => s.eventId === 'evt-ancien')).toBe(true)
  })
})
