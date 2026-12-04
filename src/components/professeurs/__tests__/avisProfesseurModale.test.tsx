import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* Demande client du 2026-12-04 : « un bouton dans le bloc satisfaction des élèves qui permet à
 * l'admin de voir les résultats d'enquête de satisfaction dans un pop-up. Dans le même pop-up, on
 * devrait pouvoir envoyer une enquête de satisfaction à un ou plusieurs étudiants du professeur. »
 *
 * Le disque de `KpiSatisfaction` ne disait que la répartition des notes. Ce que ce fichier garde,
 * c'est tout ce que ce disque ne montrait pas et qui fait le prix de l'enquête : QUI a répondu,
 * QUAND, et surtout le COMMENTAIRE — la phrase qui explique la note. Plus la moitié haute de la
 * fenêtre : les enquêtes déjà envoyées et sans réponse, pour ne pas redemander son avis à
 * quelqu'un qui en a déjà une ouverte. */

let avis: {
  repondus: { jalon: Record<string, unknown>; eleve: Record<string, unknown> | null }[]
  enAttente: { jalon: Record<string, unknown>; eleve: Record<string, unknown> | null }[]
}
const recharger = vi.fn()

vi.mock('../../../hooks/useAvisProfesseur', () => ({
  useAvisProfesseur: () => ({ avis, loading: false, erreur: null, recharger }),
}))

vi.mock('../../../lib/jetonAcces', () => ({ jetonAcces: async () => 'jeton' }))

const envois: { teacherId: string; studentIds: string[] }[] = []
let reponseEnvoi: { ok: boolean; corps: unknown } = {
  ok: true,
  corps: { posees: 1, emails: 1, resultats: [{ studentId: 'e-1', nom: 'Anaïs RASOANAIVO', enquetePosee: true, emailEnvoye: true }] },
}

const { AvisProfesseurModale } = await import('../AvisProfesseurModale')

function ligne(id: string, note: number, commentaire: string | null, repondu: string | null) {
  return {
    jalon: {
      id,
      student_id: 'e-1',
      jalon: 'mi_parcours',
      note_globale: note,
      note_pedagogie: null,
      commentaire,
      repondu_le: repondu,
      declenche_le: '2026-11-02T08:00:00Z',
    },
    eleve: { id: 'e-1', prenom: 'Anaïs', nom: 'RASOANAIVO' },
  }
}

function rendre(eleves = [{ id: 'e-1', libelle: 'Anaïs RASOANAIVO' }]) {
  return render(
    <AvisProfesseurModale teacherId="prof-1" nomProfesseur="Rado ANDRIANIRINA" eleves={eleves} onFermer={() => {}} />,
  )
}

beforeEach(() => {
  envois.length = 0
  recharger.mockClear()
  avis = { repondus: [], enAttente: [] }
  reponseEnvoi = {
    ok: true,
    corps: { posees: 1, emails: 1, resultats: [{ studentId: 'e-1', nom: 'Anaïs RASOANAIVO', enquetePosee: true, emailEnvoye: true }] },
  }
  vi.stubGlobal('fetch', async (_url: string, options: { body: string }) => {
    envois.push(JSON.parse(options.body))
    return { ok: reponseEnvoi.ok, json: async () => reponseEnvoi.corps }
  })
})

describe('AvisProfesseurModale — lire les avis', () => {
  it('montre le commentaire de l’élève, pas seulement sa note', () => {
    avis.repondus = [ligne('j-1', 4, 'Les explications sont claires, j’aimerais plus d’oral.', '2026-11-20T09:00:00Z')]

    rendre()

    expect(screen.getByText(/Les explications sont claires/)).toBeTruthy()
    expect(screen.getByText('Anaïs RASOANAIVO')).toBeTruthy()
  })

  it('le dit quand aucun avis n’est encore arrivé, sans laisser un cadre vide', () => {
    rendre()

    expect(screen.getByText('Aucun avis pour le moment')).toBeTruthy()
  })

  it('signale les enquêtes qui attendent encore une réponse', async () => {
    avis.enAttente = [ligne('j-2', 0, null, null)]

    rendre()

    expect(screen.getByText(/En attente de réponse \(1\)/)).toBeTruthy()

    /* Et au moment de choisir qui solliciter, la suggestion porte la mention — sans que l'élève
       soit retiré de la liste : relancer reste une décision de l'administration, elle doit
       seulement la prendre en connaissance. */
    fireEvent.change(screen.getByPlaceholderText('Rechercher un étudiant…'), { target: { value: 'Anaïs' } })
    expect(await screen.findByText(/Une enquête attend déjà sa réponse/)).toBeTruthy()
  })
})

describe('AvisProfesseurModale — envoyer une enquête', () => {
  it('n’envoie rien tant qu’aucun élève n’est choisi', () => {
    rendre()

    const bouton = screen.getByRole('button', { name: /Envoyer l’enquête/ })
    expect((bouton as HTMLButtonElement).disabled).toBe(true)
  })

  it('envoie à l’élève choisi et rend compte élève par élève', async () => {
    rendre()

    fireEvent.change(screen.getByPlaceholderText('Rechercher un étudiant…'), { target: { value: 'Anaïs' } })
    fireEvent.click(await screen.findByText('Anaïs RASOANAIVO'))
    fireEvent.click(screen.getByRole('button', { name: /Envoyer l’enquête/ }))

    await waitFor(() => expect(envois).toHaveLength(1))
    expect(envois[0]).toEqual({ teacherId: 'prof-1', studentIds: ['e-1'] })
    expect(await screen.findByText(/enquête envoyée, e-mail parti/)).toBeTruthy()
    /* La liste doit se rafraîchir : sans cela l'admin peut renvoyer la même enquête deux fois. */
    expect(recharger).toHaveBeenCalled()
  })

  it('dit que l’enquête est posée même quand l’e-mail n’est pas parti', async () => {
    reponseEnvoi = {
      ok: true,
      corps: {
        posees: 1,
        emails: 0,
        resultats: [
          { studentId: 'e-1', nom: 'Anaïs RASOANAIVO', enquetePosee: true, emailEnvoye: false, raison: 'Aucune adresse e-mail.' },
        ],
      },
    }

    rendre()
    fireEvent.change(screen.getByPlaceholderText('Rechercher un étudiant…'), { target: { value: 'Anaïs' } })
    fireEvent.click(await screen.findByText('Anaïs RASOANAIVO'))
    fireEvent.click(screen.getByRole('button', { name: /Envoyer l’enquête/ }))

    expect(await screen.findByText(/enquête posée dans son espace/)).toBeTruthy()
    expect(screen.getByText(/Aucune adresse e-mail/)).toBeTruthy()
  })

  it('ne propose aucun envoi quand le professeur n’a pas d’élève', () => {
    rendre([])

    expect(screen.getByText(/aucun élève rattaché/)).toBeTruthy()
    expect(screen.queryByPlaceholderText('Rechercher un étudiant…')).toBeNull()
  })
})
