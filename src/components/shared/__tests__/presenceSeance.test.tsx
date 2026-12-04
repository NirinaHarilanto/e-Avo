import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'

/* Demande client du 2026-12-04 : « il faudrait que sur le pop-up, les étudiants concernés par la
   séance soient visibles et leur présence soit modifiable par le professeur concerné et l'admin
   même si la séance est clôturée ».
 *
 * Ce bloc s'affiche pour tout le monde — c'est la moitié « visibles » de la demande — mais il ne
 * s'OUVRE que pour l'administration et le professeur de la séance. Un élève peut avoir plusieurs
 * professeurs depuis 0138 : celui de l'autre séance n'a rien à corriger ici. Le serveur repose la
 * même question (api/professeur/corriger-presence.ts) ; ces tests portent sur ce qui est proposé
 * à l'écran, pas sur ce qui est autorisé. */

let profilConnecte: Record<string, unknown> | null = null
vi.mock('../../../context/ProfileContext', () => ({
  useProfileContext: () => ({ profile: profilConnecte, session: { access_token: 'jeton-test' } }),
}))
vi.mock('../../../lib/jetonAcces', () => ({ jetonAcces: async () => 'jeton-test' }))

const { PresenceSeance } = await import('../PresenceSeance')

type Props = Parameters<typeof PresenceSeance>[0]

const seance = {
  id: 'seance-1',
  teacher_id: 'prof-1',
  statut: 'terminee',
  cohort_id: null,
  duree_minutes: 60,
} as unknown as Props['session']

const inscriptions = [
  { student_id: 'e1', present: true, etudiant: { prenom: 'Larissa', nom: 'Raoelimbololona' } },
  { student_id: 'e2', present: false, etudiant: { prenom: 'Patricia', nom: 'Rakoto' } },
] as unknown as Props['inscriptions']

let appels: { url: string; corps: Record<string, unknown> }[] = []
function brancherFetch(reponse: Record<string, unknown>, ok = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body: string }) => {
      appels.push({ url, corps: JSON.parse(init.body) })
      return { ok, json: async () => reponse } as unknown as Response
    }),
  )
}

beforeEach(() => {
  appels = []
  profilConnecte = { id: 'prof-1', role: 'professeur' }
  brancherFetch({ ok: true, heuresAjoutees: 0, heuresRetirees: 1, heuresInchangees: false })
})

describe('PresenceSeance — qui voit, qui peut corriger', () => {
  it('montre l’émargement de chaque élève', () => {
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    expect(screen.getByText('Larissa Raoelimbololona')).toBeTruthy()
    expect(screen.getByText('Présent(e)')).toBeTruthy()
    expect(screen.getByText('Patricia Rakoto')).toBeTruthy()
    expect(screen.getByText('Absent(e)')).toBeTruthy()
  })

  it('propose la correction au professeur de la séance', () => {
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    expect(screen.getByRole('button', { name: /Corriger l’émargement/ })).toBeTruthy()
  })

  it('la propose à l’administration', () => {
    profilConnecte = { id: 'admin-1', role: 'admin_etablissement' }
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    expect(screen.getByRole('button', { name: /Corriger l’émargement/ })).toBeTruthy()
  })

  it('ne la propose PAS à un autre professeur', () => {
    profilConnecte = { id: 'prof-2', role: 'professeur' }
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    expect(screen.queryByRole('button', { name: /Corriger l’émargement/ })).toBeNull()
    /* L'émargement reste visible, lui : c'est la première moitié de la demande. */
    expect(screen.getByText('Larissa Raoelimbololona')).toBeTruthy()
  })

  it('ne la propose pas à l’élève', () => {
    profilConnecte = { id: 'e1', role: 'etudiant' }
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    expect(screen.queryByRole('button', { name: /Corriger l’émargement/ })).toBeNull()
  })

  it('n’affiche rien quand personne n’est inscrit', () => {
    const { container } = render(<PresenceSeance session={seance} inscriptions={[]} />)
    expect(container.textContent).toBe('')
  })
})

describe('PresenceSeance — correction', () => {
  it('envoie l’émargement COMPLET, pas seulement la case touchée', async () => {
    const onChange = vi.fn()
    render(<PresenceSeance session={seance} inscriptions={inscriptions} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /Corriger l’émargement/ }))
    /* Larissa passe absente ; Patricia n'est pas touchée, mais part quand même dans la requête :
       le serveur réconcilie le grand livre sur l'émargement entier. */
    fireEvent.click(screen.getByRole('checkbox', { name: /Larissa/ }))
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer l’émargement/ }))

    await waitFor(() => expect(appels).toHaveLength(1))
    expect(appels[0].url).toBe('/api/professeur/corriger-presence')
    expect(appels[0].corps).toEqual({
      sessionId: 'seance-1',
      presences: [
        { studentId: 'e1', present: false },
        { studentId: 'e2', present: false },
      ],
    })
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(screen.getByText(/l’heure rendue au forfait/)).toBeTruthy()
  })

  /* Rien à enregistrer sans changement : la route refuse (400), et proposer le bouton quand même
     ferait croire à une panne. */
  it('garde le bouton d’enregistrement inactif tant que rien n’a changé', async () => {
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    fireEvent.click(screen.getByRole('button', { name: /Corriger l’émargement/ }))
    const bouton = screen.getByRole('button', { name: /Enregistrer l’émargement/ }) as HTMLButtonElement
    expect(bouton.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Patricia/ }))
    expect((screen.getByRole('button', { name: /Enregistrer l’émargement/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('annonce à l’avance qu’un cours collectif ne verra bouger aucune heure', async () => {
    const vague = { ...(seance as object), cohort_id: 'vague-1' } as Props['session']
    render(<PresenceSeance session={vague} inscriptions={inscriptions} />)
    fireEvent.click(screen.getByRole('button', { name: /Corriger l’émargement/ }))
    expect(screen.getByText(/les heures suivent le rythme du groupe/)).toBeTruthy()
  })

  it('prévient quand le forfait va être débité', async () => {
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    fireEvent.click(screen.getByRole('button', { name: /Corriger l’émargement/ }))
    expect(screen.getByText(/une absence lui rend son heure/)).toBeTruthy()
    expect(screen.getByText(/crédit du professeur, lui, ne bouge pas/)).toBeTruthy()
  })

  it('affiche le refus du serveur sans fermer la saisie', async () => {
    brancherFetch({ error: 'Cette séance n’est pas la vôtre.' }, false)
    render(<PresenceSeance session={seance} inscriptions={inscriptions} />)
    fireEvent.click(screen.getByRole('button', { name: /Corriger l’émargement/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Larissa/ }))
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer l’émargement/ }))
    await waitFor(() => expect(screen.getByText('Cette séance n’est pas la vôtre.')).toBeTruthy())
    expect(screen.getByRole('button', { name: /Enregistrer l’émargement/ })).toBeTruthy()
  })
})
