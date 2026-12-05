import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* UN ÉVÉNEMENT SE MODIFIE ET SE SUPPRIME DANS L'AGENDA QUI LE DÉTIENT, PAS DANS CELUI DU
 * PROFESSEUR DU MOMENT.
 *
 * Changer le professeur d'un élève se fait en SQL (`attribuer_professeur`, 0055 ;
 * `remplacer_professeur`, 0148) : `sessions.teacher_id` est réécrit, et Google n'en sait rien.
 * L'événement reste donc dans l'agenda du PRÉCÉDENT professeur, seul compte habilité à y toucher.
 *
 * `deplacerVisio`, `synchroniserInvitesVisio` et `annulerVisio` visaient l'hôte déduit du
 * `teacher_id` courant. Sur une séance transférée, Google répondait 404 — indistinguable d'un
 * événement déjà effacé — et l'incident était avalé. Conséquences mesurées en production le
 * 2026-12-05 : 89 événements « HOC - … » debout dans l'agenda de professeurs qui n'avaient plus
 * ces cours, dont 63 chez une seule et jusqu'en mars 2027, et une séance annulée dans HOC qui
 * restait affichée chez son ancien professeur.
 *
 * `organisateur_email` portait la réponse depuis le début : écrit à chaque création, jamais relu
 * pour viser le bon agenda. */

const SUPPRESSIONS: { jeton: string; eventId: string }[] = []
const DEPLACEMENTS: { jeton: string; eventId: string }[] = []

const ANCIENNE_PROFESSEURE = {
  type: 'professeur' as const,
  profileId: 'prof-raissa',
  accessToken: 'jeton-raissa',
  googleEmail: 'raissa@gmail.com',
}
const NOUVEAU_PROFESSEUR = {
  type: 'professeur' as const,
  profileId: 'prof-faniry',
  accessToken: 'jeton-faniry',
  googleEmail: 'faniry@gmail.com',
}

/* L'adresse que `video_sessions.organisateur_email` annonce. `null` reproduit une visio d'avant
   0107, qui n'enregistrait pas encore son hôte. */
let detenteurAnnonce: string | null = ANCIENNE_PROFESSEURE.googleEmail

vi.mock('../google.js', () => ({
  /* Le vrai `integrationDetentriceDeLEvenement` est exercé par son propre bloc plus bas ; ici on
     ne retient que son contrat : l'adresse annoncée donne son compte, et rien d'autre. */
  integrationDetentriceDeLEvenement: async (_client: unknown, email: string | null) =>
    email === ANCIENNE_PROFESSEURE.googleEmail ? ANCIENNE_PROFESSEURE : null,
  /* L'hôte ATTENDU : le professeur actuel de la séance. C'est lui que l'ancien code visait. */
  integrationHoteDeLaSession: async () => NOUVEAU_PROFESSEUR,
  supprimerEvenement: async (hote: { accessToken: string }, eventId: string) => {
    SUPPRESSIONS.push({ jeton: hote.accessToken, eventId })
  },
  deplacerEvenement: async (hote: { accessToken: string }, eventId: string) => {
    DEPLACEMENTS.push({ jeton: hote.accessToken, eventId })
  },
  modifierEvenementVisio: async () => {},
  noterErreurGoogle: async () => {},
  noterErreurHote: async () => {},
}))

vi.mock('../creerSeance.js', () => ({
  emailsParticipants: async () => ({ emails: ['eleve@exemple.test'], titreCours: 'HOC - Nomena A.' }),
  messageErreur: (e: unknown) => (e instanceof Error ? e.message : 'erreur'),
}))

/* Faux client : une seule séance, une seule visio, dont l'événement est détenu par l'ancienne
   professeure. */
function clientFactice() {
  const ecritures: Record<string, unknown>[] = []
  const client = {
    ecritures,
    from(table: string) {
      const chainon = {
        select: () => chainon,
        eq: () => chainon,
        maybeSingle: () =>
          Promise.resolve({
            data:
              table === 'video_sessions'
                ? { google_event_id: 'evt-chez-raissa', room_ref: 'https://visio.test/hoc', organisateur_email: detenteurAnnonce }
                : table === 'sessions'
                  ? { teacher_id: NOUVEAU_PROFESSEUR.profileId, type: 'individuel', cohort_class_id: null }
                  : null,
            error: null,
          }),
        update: (valeurs: Record<string, unknown>) => {
          ecritures.push({ table, ...valeurs })
          return chainon
        },
        then: (onF: (v: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: [{ student_id: 'eleve-1' }], error: null }).then(onF),
      }
      return chainon
    },
  }
  return client as unknown as Parameters<typeof import('../synchroniserVisio.js').annulerVisio>[0] & {
    ecritures: Record<string, unknown>[]
  }
}

const { annulerVisio, deplacerVisio } = await import('../synchroniserVisio.js')

beforeEach(() => {
  SUPPRESSIONS.length = 0
  DEPLACEMENTS.length = 0
  detenteurAnnonce = ANCIENNE_PROFESSEURE.googleEmail
})

describe('annulerVisio', () => {
  it('supprime l’événement dans l’agenda qui le DÉTIENT, pas dans celui du professeur actuel', async () => {
    await annulerVisio(clientFactice(), { sessionId: 'seance-1', etablissementId: 'etab-1' })

    expect(SUPPRESSIONS).toEqual([{ jeton: ANCIENNE_PROFESSEURE.accessToken, eventId: 'evt-chez-raissa' }])
    /* Et surtout : jamais avec le jeton du nouveau professeur, qui n'a aucun droit sur cet
       événement. Google y répondait 404, l'erreur était avalée, le cours survivait. */
    expect(SUPPRESSIONS.some((s) => s.jeton === NOUVEAU_PROFESSEUR.accessToken)).toBe(false)
  })

  it('retombe sur le professeur de la séance quand aucun détenteur n’est enregistré', async () => {
    detenteurAnnonce = null

    await annulerVisio(clientFactice(), { sessionId: 'seance-1', etablissementId: 'etab-1' })

    /* Les visios d'avant 0107 n'ont pas d'`organisateur_email` : l'hôte attendu est alors la
       meilleure approximation disponible, et vaut mieux que de ne rien tenter. */
    expect(SUPPRESSIONS).toEqual([{ jeton: NOUVEAU_PROFESSEUR.accessToken, eventId: 'evt-chez-raissa' }])
  })

  it('marque la visio annulée en base même quand Google n’a rien pu faire', async () => {
    detenteurAnnonce = 'compte-inconnu@gmail.com'
    const client = clientFactice()

    await annulerVisio(client, { sessionId: 'seance-1', etablissementId: 'etab-1' })

    expect(client.ecritures).toContainEqual({ table: 'video_sessions', statut: 'annulee' })
  })
})

describe('deplacerVisio', () => {
  it('déplace l’événement avec le jeton de son détenteur', async () => {
    await deplacerVisio(clientFactice(), {
      sessionId: 'seance-1',
      etablissementId: 'etab-1',
      debut: '2026-12-20T07:00:00.000Z',
      dureeMinutes: 60,
    })

    expect(DEPLACEMENTS).toEqual([{ jeton: ANCIENNE_PROFESSEURE.accessToken, eventId: 'evt-chez-raissa' }])
  })
})
