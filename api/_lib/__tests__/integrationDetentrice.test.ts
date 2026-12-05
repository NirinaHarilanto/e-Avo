import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/* QUI DÉTIENT L'ÉVÉNEMENT, retrouvé depuis l'adresse notée à sa création.
 *
 * Complément de `evenementChezSonDetenteur.test.ts`, qui vérifie que les synchronisations visent
 * bien ce compte : ici c'est la résolution elle-même qui est exercée, avec un vrai jeton chiffré
 * et déchiffré. */

process.env.GOOGLE_CLIENT_ID = 'client-test'
process.env.GOOGLE_CLIENT_SECRET = 'secret-test'
process.env.GOOGLE_REDIRECT_URI = 'https://exemple.test/retour'
process.env.GOOGLE_TOKEN_KEY = 'cle-de-chiffrement-de-test'

const SCOPE_ECRITURE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email'
const SCOPE_LECTURE = 'https://www.googleapis.com/auth/calendar.readonly'

let jetonChiffre = ''
let personnelles: { profile_id: string; google_email: string; refresh_token_chiffre: string; scope: string }[] = []
let etablissement: { etablissement_id: string; google_email: string; refresh_token_chiffre: string } | null = null

function clientFactice() {
  return {
    from(table: string) {
      const tests: ((l: Record<string, unknown>) => boolean)[] = []
      const lignes = (): Record<string, unknown>[] =>
        table === 'google_integrations_personnelles'
          ? (personnelles as unknown as Record<string, unknown>[])
          : etablissement
            ? [etablissement as unknown as Record<string, unknown>]
            : []
      const resultat = () => lignes().filter((l) => tests.every((t) => t(l)))
      const chainon = {
        select: () => chainon,
        eq: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] === valeur)
          return chainon
        },
        maybeSingle: () => Promise.resolve({ data: resultat()[0] ?? null, error: null }),
        then: (onF: (v: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: resultat(), error: null }).then(onF),
      }
      return chainon
    },
  } as unknown as Parameters<typeof integrationDetentriceDeLEvenement>[0]
}

const { chiffrer, integrationDetentriceDeLEvenement } = await import('../google.js')

beforeAll(async () => {
  jetonChiffre = await chiffrer('jeton-de-rafraichissement')
})

beforeEach(() => {
  /* Tout échange de jeton rend le même accès : ce n'est pas lui qui est testé ici. */
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'acces-frais' })))
  etablissement = {
    etablissement_id: 'etab-1',
    google_email: 'admin@harionlineclub.com',
    refresh_token_chiffre: jetonChiffre,
  }
  personnelles = [
    {
      profile_id: 'prof-raissa',
      google_email: 'raissa@gmail.com',
      refresh_token_chiffre: jetonChiffre,
      scope: SCOPE_ECRITURE,
    },
  ]
})

describe('integrationDetentriceDeLEvenement', () => {
  it('rend le compte personnel du professeur annoncé', async () => {
    const detenteur = await integrationDetentriceDeLEvenement(clientFactice(), 'raissa@gmail.com', 'etab-1')

    expect(detenteur).toMatchObject({ type: 'professeur', profileId: 'prof-raissa', googleEmail: 'raissa@gmail.com' })
  })

  /* Google rend parfois l'adresse avec une casse différente de celle enregistrée : la comparaison
     passe par `memeAdresseGoogle`, pas par l'égalité de chaînes. */
  it('reconnaît l’adresse quelle qu’en soit la casse', async () => {
    const detenteur = await integrationDetentriceDeLEvenement(clientFactice(), 'Raissa@Gmail.com', 'etab-1')

    expect(detenteur).toMatchObject({ profileId: 'prof-raissa' })
  })

  it('rend le compte de l’établissement quand c’est lui qui héberge', async () => {
    const detenteur = await integrationDetentriceDeLEvenement(
      clientFactice(),
      'admin@harionlineclub.com',
      'etab-1',
    )

    expect(detenteur).toMatchObject({ type: 'etablissement', etablissementId: 'etab-1' })
  })

  /* Un jeton en lecture seule (connexions d'avant 0107) ne supprime ni ne modifie rien : autant
     le dire ici que laisser Google refuser l'écriture et avaler l'incident. */
  it('rend null pour un compte connecté en lecture seule', async () => {
    personnelles[0].scope = SCOPE_LECTURE

    expect(await integrationDetentriceDeLEvenement(clientFactice(), 'raissa@gmail.com', 'etab-1')).toBeNull()
  })

  it('rend null pour une adresse inconnue, laissant l’appelant retomber sur l’hôte attendu', async () => {
    expect(await integrationDetentriceDeLEvenement(clientFactice(), 'partie@gmail.com', 'etab-1')).toBeNull()
  })

  it('rend null sans rien demander quand aucune adresse n’est enregistrée', async () => {
    expect(await integrationDetentriceDeLEvenement(clientFactice(), null, 'etab-1')).toBeNull()
  })
})
