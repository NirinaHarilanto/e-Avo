import { beforeEach, describe, expect, it, vi } from 'vitest'

/* ON SUPPRIME DANS L'AGENDA PERSONNEL DE QUELQU'UN : les gardes comptent autant que l'action.
 *
 * Les cours fantômes viennent d'un changement de professeur — fait en SQL (0055, 0148), donc hors
 * de portée de Google — qui laisse l'événement dans l'agenda du précédent. 89 constatés en
 * production le 2026-12-05, dont 63 chez une seule professeure jusqu'en mars 2027.
 *
 * Trois règles que ces tests figent :
 *  — les événements DÉJÀ PASSÉS ne sont jamais touchés : l'historique d'un professeur lui
 *    appartient, même quand HOC ne le réclame plus ;
 *  — un seul agenda illisible interdit TOUTE suppression : ses événements passeraient pour
 *    réclamés par personne, et on effacerait de vrais cours ;
 *  — la liste supprimée est celle que le serveur recalcule, jamais celle que le navigateur
 *    envoie. */

const SUPPRIMES: { jeton: string; eventId: string }[] = []
let refusDeGoogle: string | null = null

const AGENDA_RAISSA = { accessToken: 'jeton-raissa', googleEmail: 'raissa@gmail.com' }
const AGENDA_ETABLISSEMENT = { accessToken: 'jeton-etab', googleEmail: 'admin@harionlineclub.com' }

let audit = {
  tousLisibles: true,
  comptes: [
    { email: 'raissa@gmail.com', proprietaire: 'Raissa N.', lisible: true, evenements: 12, erreur: null as string | null },
  ],
  orphelins: [
    { eventId: 'evt-futur-1', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2027-01-06T04:00:00.000Z', aVenir: true },
    { eventId: 'evt-futur-2', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2027-01-08T04:00:00.000Z', aVenir: true },
    { eventId: 'evt-passe', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2026-11-25T04:00:00.000Z', aVenir: false },
  ],
  hotesParEmail: new Map([
    ['raissa@gmail.com', AGENDA_RAISSA],
    ['admin@harionlineclub.com', AGENDA_ETABLISSEMENT],
  ]),
}

vi.mock('../../_lib/integriteAgendas.js', () => ({
  auditAgendas: async () => audit,
}))

vi.mock('../../_lib/google.js', () => ({
  supprimerEvenement: async (hote: { accessToken: string }, eventId: string) => {
    if (refusDeGoogle) throw new Error(refusDeGoogle)
    SUPPRIMES.push({ jeton: hote.accessToken, eventId })
  },
}))

vi.mock('../../_lib/adminAuth.js', () => ({
  AdminAuthError: class extends Error {
    status = 401
  },
  requireAdmin: async () => ({ serviceClient: {}, etablissementId: 'etab-1' }),
}))

const { default: handler } = await import('../nettoyer-evenements-fantomes.js')

const appel = () =>
  handler(new Request('https://hoc.test/api/admin/nettoyer-evenements-fantomes', { method: 'POST' }))

beforeEach(() => {
  SUPPRIMES.length = 0
  refusDeGoogle = null
  audit = {
    ...audit,
    tousLisibles: true,
    orphelins: [
      { eventId: 'evt-futur-1', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2027-01-06T04:00:00.000Z', aVenir: true },
      { eventId: 'evt-futur-2', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2027-01-08T04:00:00.000Z', aVenir: true },
      { eventId: 'evt-passe', compte: 'raissa@gmail.com', titre: 'HOC - Nomena A.', debut: '2026-11-25T04:00:00.000Z', aVenir: false },
    ],
  }
})

describe('nettoyer-evenements-fantomes', () => {
  it('retire les fantômes À VENIR dans l’agenda qui les porte, et laisse le passé intact', async () => {
    const corps = (await (await appel()).json()) as {
      supprimes: { eventId: string }[]
      parCompte: { compte: string; nombre: number }[]
    }

    expect(SUPPRIMES).toEqual([
      { jeton: AGENDA_RAISSA.accessToken, eventId: 'evt-futur-1' },
      { jeton: AGENDA_RAISSA.accessToken, eventId: 'evt-futur-2' },
    ])
    expect(corps.supprimes.map((s) => s.eventId)).not.toContain('evt-passe')
    expect(corps.parCompte).toEqual([{ compte: 'raissa@gmail.com', nombre: 2 }])
  })

  it('ne supprime RIEN quand un agenda n’a pas pu être lu', async () => {
    audit = {
      ...audit,
      tousLisibles: false,
      comptes: [
        { email: 'raissa@gmail.com', proprietaire: 'Raissa N.', lisible: false, evenements: 0, erreur: 'Jeton révoqué.' },
      ],
    }

    const reponse = await appel()
    const corps = (await reponse.json()) as { error: string }

    expect(reponse.status).toBe(409)
    expect(corps.error).toContain('Raissa N.')
    expect(corps.error).toContain('Rien n’a été supprimé')
    expect(SUPPRIMES).toEqual([])
  })

  it('rapporte un refus de Google sans le retenter', async () => {
    refusDeGoogle = 'Calendar usage limits exceeded.'

    const corps = (await (await appel()).json()) as {
      supprimes: unknown[]
      echecs: { raison: string }[]
    }

    expect(corps.supprimes).toEqual([])
    expect(corps.echecs).toHaveLength(2)
    expect(corps.echecs[0].raison).toBe('Calendar usage limits exceeded.')
  })

  it('refuse toute méthode autre que POST : la suppression ne part jamais d’un simple appel de page', async () => {
    const reponse = await handler(new Request('https://hoc.test/api/admin/nettoyer-evenements-fantomes'))

    expect(reponse.status).toBe(405)
    expect(SUPPRIMES).toEqual([])
  })

  it('signale un agenda qui n’est plus connecté plutôt que d’ignorer son fantôme', async () => {
    audit = {
      ...audit,
      orphelins: [
        { eventId: 'evt-orphelin', compte: 'partie@gmail.com', titre: 'HOC - Jessica A.', debut: '2027-02-01T04:00:00.000Z', aVenir: true },
      ],
    }

    const corps = (await (await appel()).json()) as { echecs: { compte: string; raison: string }[] }

    expect(corps.echecs).toEqual([
      { eventId: 'evt-orphelin', compte: 'partie@gmail.com', raison: 'Agenda non connecté.' },
    ])
  })
})
