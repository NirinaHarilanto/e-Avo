import { describe, expect, it, vi } from 'vitest'
import { lireToutesLesLignes, selectionParLots } from '../requetesParLots'

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`)

describe('selectionParLots', () => {
  it('ne lance aucune requête pour une liste vide', async () => {
    const requete = vi.fn()
    expect(await selectionParLots([], requete)).toEqual({ data: [], error: null })
    expect(requete).not.toHaveBeenCalled()
  })

  it('découpe en lots de la taille demandée et concatène les lignes', async () => {
    const requete = vi.fn(async (lot: string[]) => ({ data: lot.map((id) => ({ id })), error: null }))
    const { data, error } = await selectionParLots(ids(250), requete, 100)
    expect(requete).toHaveBeenCalledTimes(3)
    expect(requete.mock.calls.map(([lot]) => lot.length)).toEqual([100, 100, 50])
    expect(data).toHaveLength(250)
    expect(error).toBeNull()
  })

  it('dédoublonne les identifiants avant de découper', async () => {
    const requete = vi.fn(async (lot: string[]) => ({ data: lot, error: null }))
    await selectionParLots(['a', 'b', 'a', 'b', 'c'], requete, 2)
    expect(requete.mock.calls.map(([lot]) => lot)).toEqual([['a', 'b'], ['c']])
  })

  it('remonte l’erreur d’un lot au lieu de la taire', async () => {
    const requete = vi.fn(async (lot: string[]) =>
      lot.includes('id-150') ? { data: null, error: { message: 'URI too long' } } : { data: lot, error: null },
    )
    const { data, error } = await selectionParLots(ids(200), requete, 100)
    expect(error).toEqual({ message: 'URI too long' })
    expect(data).toHaveLength(100)
  })
})

/* Le plafond silencieux de PostgREST, celui qui a fait lire « Aucun élève inscrit » à
   l'administration sur une séance que la professeure voyait pleine (2026-12-04). Ce qui compte
   ici : AUCUNE ligne ne manque, même quand le total tombe pile sur un multiple de la page. */
describe('lireToutesLesLignes', () => {
  /* Une table factice de `total` lignes, lue par tranches comme le ferait `.range()`. */
  const table = (total: number) => {
    const lignes = Array.from({ length: total }, (_, i) => ({ id: `l-${i}` }))
    return vi.fn(async (debut: number, fin: number) => ({ data: lignes.slice(debut, fin + 1), error: null }))
  }

  it('rend tout quand une seule page suffit', async () => {
    const requete = table(7)
    const { data, error } = await lireToutesLesLignes(requete, 10)
    expect(data).toHaveLength(7)
    expect(error).toBeNull()
    expect(requete).toHaveBeenCalledTimes(1)
    expect(requete).toHaveBeenCalledWith(0, 9)
  })

  it('enchaîne les pages et rend les 1739 lignes, pas les 1000 premières', async () => {
    const requete = table(1739)
    const { data } = await lireToutesLesLignes(requete, 1000)
    expect(data).toHaveLength(1739)
    expect(data[1738]).toEqual({ id: 'l-1738' })
    expect(requete.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
    ])
  })

  it('demande une page de plus quand la dernière est pleine — sans quoi un total pile sur la page passerait pour tronqué', async () => {
    const requete = table(2000)
    const { data } = await lireToutesLesLignes(requete, 1000)
    expect(data).toHaveLength(2000)
    expect(requete).toHaveBeenCalledTimes(3)
  })

  it('remonte l’erreur avec ce qui avait déjà été lu', async () => {
    const requete = vi.fn(async (debut: number) =>
      debut === 0
        ? { data: Array.from({ length: 2 }, (_, i) => ({ id: `l-${i}` })), error: null }
        : { data: null, error: { message: 'boom' } },
    )
    const { data, error } = await lireToutesLesLignes(requete, 2)
    expect(error).toEqual({ message: 'boom' })
    expect(data).toHaveLength(2)
  })

  /* Pages demandées par vagues — correctif de latence du 2026-12-04 : les secondes pages
     s'attendaient pour rien, 2 s par table sur « Séances & visio ». Ce qui compte ici : le
     résultat doit être RIGOUREUSEMENT le même qu'en séquentiel, ordre compris. */
  it('demande les pages d’une vague ensemble, et rend les lignes dans l’ordre des pages', async () => {
    const requete = table(1739)
    const { data } = await lireToutesLesLignes(requete, 1000, 2)
    expect(data).toHaveLength(1739)
    expect(data[0]).toEqual({ id: 'l-0' })
    expect(data[1738]).toEqual({ id: 'l-1738' })
    expect(requete.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
    ])
  })

  it('n’ajoute pas les pages de la vague situées après une page incomplète', async () => {
    /* 1200 lignes lues par vagues de 3 pages de 1000 : la page 1 est incomplète, la page 2 est
       vide. Elle ne doit rien ajouter, et la lecture s'arrête là. */
    const requete = table(1200)
    const { data } = await lireToutesLesLignes(requete, 1000, 3)
    expect(data).toHaveLength(1200)
    expect(requete).toHaveBeenCalledTimes(3)
  })

  it('reste séquentiel par défaut, pour ne pas faire payer une requête de plus aux petites tables', async () => {
    const requete = table(7)
    await lireToutesLesLignes(requete, 10)
    expect(requete).toHaveBeenCalledTimes(1)
  })

  it('remonte l’erreur d’une page de la vague', async () => {
    const requete = vi.fn(async (debut: number) =>
      debut === 0
        ? { data: Array.from({ length: 2 }, (_, i) => ({ id: `l-${i}` })), error: null }
        : { data: null, error: { message: 'boom' } },
    )
    const { data, error } = await lireToutesLesLignes(requete, 2, 2)
    expect(error).toEqual({ message: 'boom' })
    expect(data).toHaveLength(2)
  })

  it('s’arrête au garde-fou plutôt que de boucler sans fin', async () => {
    /* Une requête qui rend toujours une page pleine : l'ordre est instable, ou les données
       bougent sous la pagination. 100 pages, puis on rend la main. */
    const requete = vi.fn(async () => ({ data: [{ id: 'x' }, { id: 'y' }], error: null }))
    const { data, error } = await lireToutesLesLignes(requete, 2)
    expect(requete).toHaveBeenCalledTimes(100)
    expect(data).toHaveLength(200)
    expect(error).toBeNull()
  })
})
