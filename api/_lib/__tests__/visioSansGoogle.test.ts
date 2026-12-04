import { beforeEach, describe, expect, it, vi } from 'vitest'

/* UNE PANNE GOOGLE NE DOIT PAS COÛTER LE COURS — signalé par le client le 2026-12-04 : « les
 * liens Jitsi ne sont pas visibles ».
 *
 * Une salle Jitsi ne demande rien à Google : son adresse est tirée au sort dans l'application.
 * Ce qui se perd quand Calendar est indisponible — compte déconnecté, jeton expiré, quota — c'est
 * l'événement d'agenda et l'invitation automatique, jamais la salle elle-même.
 *
 * Jusqu'ici l'échec écrivait `provider: 'stub'` avec l'identifiant de la séance en guise de lien.
 * `estLienReel()` rejette ce fournisseur, donc AUCUN bouton « Rejoindre » n'apparaissait, ni côté
 * professeur ni côté élève. 12 séances à venir étaient dans cet état en production ce jour-là. */

const inserts: Record<string, unknown>[] = []

vi.mock('../google.js', async () => {
  const reel = await vi.importActual<typeof import('../google.js')>('../google.js')
  return {
    ...reel,
    /* La panne, sous ses deux formes : aucun compte hôte déterminable, ou Calendar qui refuse. */
    integrationHoteReunion: vi.fn(async () => {
      throw new Error('Aucun compte Google connecté.')
    }),
    creerEvenementVisio: vi.fn(async () => {
      throw new Error('Calendar indisponible.')
    }),
    noterErreurGoogle: vi.fn(async () => {}),
    noterErreurHote: vi.fn(async () => {}),
    /* La vraie, volontairement : c'est elle qu'on vérifie. */
    nouveauLienVisio: reel.nouveauLienVisio,
  }
})

function clientFactice() {
  return {
    from(table: string) {
      return {
        insert: async (valeurs: Record<string, unknown>) => {
          inserts.push({ table, ...valeurs })
          return { error: null }
        },
        select: () => ({
          in: async () => ({ data: [], error: null }),
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }
    },
  }
}

const { creerVisioconference } = await import('../creerSeance.js')

beforeEach(() => {
  inserts.length = 0
})

describe('creerVisioconference — Google indisponible', () => {
  it('pose quand même une salle Jitsi ouvrable, jamais un lien factice', async () => {
    await creerVisioconference(clientFactice() as never, {
      sessionId: 'seance-1',
      etablissementId: 'etab-1',
      teacherId: 'prof-1',
      studentIds: ['eleve-1'],
      debut: '2026-12-10T07:00:00.000Z',
      dureeMinutes: 60,
      type: 'individuel',
    })

    const ligne = inserts.find((i) => i.table === 'video_sessions')
    expect(ligne).toBeDefined()
    expect(ligne?.provider).toBe('jitsi')
    expect(String(ligne?.room_ref)).toMatch(/^https:\/\/\S+\/hoc[a-z]{24}$/)
    /* Jamais l'identifiant de la séance en guise de lien : c'était tout le défaut. */
    expect(ligne?.room_ref).not.toBe('seance-1')
  })

  /* Aucun événement Calendar n'existe : personne n'héberge encore cette réunion. C'est aussi ce
     qui fait reprendre la ligne par realigner-visios.ts dès que Google revient — il y pose
     l'événement et l'invitation sans changer le lien déjà distribué. */
  it('ne s’invente pas d’hôte ni d’événement Google', async () => {
    await creerVisioconference(clientFactice() as never, {
      sessionId: 'seance-2',
      etablissementId: 'etab-1',
      teacherId: 'prof-1',
      studentIds: ['eleve-1'],
      debut: '2026-12-10T07:00:00.000Z',
      dureeMinutes: 60,
      type: 'collectif',
    })

    const ligne = inserts.find((i) => i.table === 'video_sessions')
    expect(ligne?.organisateur_email).toBeUndefined()
    expect(ligne?.google_event_id).toBeUndefined()
    expect(ligne?.statut).toBe('planifiee')
  })

  it('tire une salle différente à chaque séance', async () => {
    for (const sessionId of ['s-a', 's-b']) {
      await creerVisioconference(clientFactice() as never, {
        sessionId,
        etablissementId: 'etab-1',
        teacherId: 'prof-1',
        studentIds: [],
        debut: '2026-12-10T07:00:00.000Z',
        dureeMinutes: 60,
        type: 'individuel',
      })
    }
    const salles = inserts.filter((i) => i.table === 'video_sessions').map((i) => i.room_ref)
    expect(salles).toHaveLength(2)
    expect(new Set(salles).size).toBe(2)
  })
})
