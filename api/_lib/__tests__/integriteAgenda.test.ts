import { beforeEach, describe, expect, it, vi } from 'vitest'
import { evenementAccessible, inventaireAgenda } from '../google.js'

/* UN ÉVÉNEMENT SUPPRIMÉ COMPTE POUR ABSENT.
 *
 * Signalé par le client le 2026-12-05 : « une professeur s'est plaint qu'elle a perdu certains
 * évènements ». Google ne supprime pas tout de suite : il garde l'événement effacé et continue de
 * le rendre avec `status: 'cancelled'`, invisible dans l'agenda de chacun mais parfaitement
 * lisible par l'API. `evenementAccessible` ne regardait que le code HTTP — 200 — et le déclarait
 * donc intact.
 *
 * Conséquence : la séance existait dans HOC, pointait un `google_event_id` que Google acceptait de
 * rendre, et n'apparaissait nulle part dans l'agenda du professeur. Le réalignement la croyait en
 * place et ne la recréait jamais : elle était perdue sans recours. */

const integration = { accessToken: 'jeton-test', googleEmail: 'prof@gmail.com' }

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('evenementAccessible', () => {
  it('rend faux pour un événement SUPPRIMÉ, que Google rend pourtant en 200', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'cancelled' })))

    expect(await evenementAccessible(integration, 'evt-efface')).toBe(false)
  })

  it('rend vrai pour un événement bien en place', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'confirmed' })))

    expect(await evenementAccessible(integration, 'evt-vivant')).toBe(true)
  })

  it('rend faux quand l’agenda n’est pas celui qui porte l’événement', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('non trouvé', { status: 404 })))

    expect(await evenementAccessible(integration, 'evt-ailleurs')).toBe(false)
  })

  /* Prudence volontaire : sans statut lisible, on le croit présent. Le recréer à tort laisserait
     un DOUBLON dans l'agenda du professeur et renverrait une invitation pour rien — pire que de
     laisser passer un diagnostic. */
  it('rend vrai quand le statut est illisible, plutôt que de recréer à tort', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('pas du json', { status: 200 })))

    expect(await evenementAccessible(integration, 'evt-muet')).toBe(true)
  })
})

describe('inventaireAgenda', () => {
  const debut = new Date('2026-12-01T00:00:00.000Z')
  const fin = new Date('2026-12-31T00:00:00.000Z')

  it('demande les événements supprimés et les signale comme tels', async () => {
    const appels = vi.fn(async () =>
      Response.json({
        items: [
          { id: 'evt-1', summary: 'HOC - Aina N.', status: 'confirmed', start: { dateTime: '2026-12-10T07:00:00Z' } },
          { id: 'evt-2', summary: 'HOC - Sahy R.', status: 'cancelled', start: { dateTime: '2026-12-11T07:00:00Z' } },
        ],
      }),
    )
    vi.stubGlobal('fetch', appels)

    const lignes = await inventaireAgenda(integration, debut, fin)

    /* Sans `showDeleted`, l'événement effacé serait simplement absent de la liste : « supprimé »
       deviendrait indiscernable de « jamais créé sur ce compte ». */
    const [url] = appels.mock.calls[0] as unknown as [URL]
    expect(String(url)).toContain('showDeleted=true')
    expect(lignes.map((l) => [l.id, l.annule])).toEqual([
      ['evt-1', false],
      ['evt-2', true],
    ])
  })

  /* Une séance récurrente est stockée avec l'identifiant du MAÎTRE de la série. Google rend les
     instances, chacune portant `recurringEventId` : sans le relever, toute séance récurrente
     passerait pour perdue. */
  it('relève aussi l’identifiant de la série, celui que la base stocke', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          items: [
            {
              id: 'evt-instance-3',
              summary: 'HOC - Cours co Intermediate',
              status: 'confirmed',
              start: { dateTime: '2026-12-15T07:00:00Z' },
              recurringEventId: 'evt-maitre',
            },
          ],
        }),
      ),
    )

    const lignes = await inventaireAgenda(integration, debut, fin)

    expect(lignes[0].serieId).toBe('evt-maitre')
  })

  it('enchaîne les pages tant que Google en annonce une suivante', async () => {
    let tour = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        tour += 1
        return tour === 1
          ? Response.json({ nextPageToken: 'page-2', items: [{ id: 'a', status: 'confirmed', start: { dateTime: 'x' } }] })
          : Response.json({ items: [{ id: 'b', status: 'confirmed', start: { dateTime: 'y' } }] })
      }),
    )

    const lignes = await inventaireAgenda(integration, debut, fin)

    expect(lignes.map((l) => l.id)).toEqual(['a', 'b'])
    expect(tour).toBe(2)
  })

  it('remonte l’erreur Google au lieu de rendre un inventaire vide, qui ferait croire à un agenda perdu', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: { message: 'Invalid Credentials' } }, { status: 401 })),
    )

    await expect(inventaireAgenda(integration, debut, fin)).rejects.toThrow('Invalid Credentials')
  })
})
