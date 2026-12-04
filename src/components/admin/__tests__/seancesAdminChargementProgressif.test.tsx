import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

/* Correctif de latence du 2026-12-04, signalé par le client : « je remarque des temps de latence
 * au niveau du chargement des pages ». Cet écran mettait 7,4 s à s'afficher parce qu'il
 * rapatriait tout l'historique — 1351 séances, 1806 inscriptions, 1348 visios — pour montrer une
 * semaine. Il charge désormais la semaine affichée d'abord, le reste ensuite.
 *
 * Ce que ces tests tiennent :
 *   - l'écran s'affiche sans attendre l'historique (c'est tout l'intérêt) ;
 *   - mais les chiffres qui portent sur l'ensemble patientent sur « … » au lieu d'annoncer un
 *     total partiel qui se corrigerait tout seul sous les yeux — sauf « Cette semaine », exact
 *     dès la première seconde ;
 *   - la « Vue globale », qui montre l'historique entier, l'attend au lieu d'en afficher un
 *     morceau. */

const uneSeance = (id: string, statut: 'planifiee' | 'annulee') => ({
  session: {
    id,
    statut,
    debut: new Date().toISOString(),
    fin: new Date(Date.now() + 3600000).toISOString(),
    teacher_id: 'prof-1',
    type: 'individuel',
    etablissement_id: 'etab-1',
  },
  professeur: { id: 'prof-1', prenom: 'Nirina', nom: 'RAKOTONJANAHARY' },
  inscriptions: [],
  video: null,
})

const etatHook = { chargementComplet: true }

vi.mock('../../../hooks/useSeancesAdmin', () => ({
  useSeancesAdmin: () => ({
    seances: [uneSeance('s-1', 'planifiee'), uneSeance('s-2', 'annulee')],
    loading: false,
    chargementComplet: etatHook.chargementComplet,
    erreur: null,
    recharger: vi.fn(),
  }),
}))
vi.mock('../../../hooks/useProfesseurs', () => ({
  useProfesseurs: () => ({ professeurs: [{ id: 'prof-1', prenom: 'Nirina', nom: 'RAKOTONJANAHARY', etablissement_id: 'etab-1' }] }),
}))
vi.mock('../../../hooks/useEtudiants', () => ({ useEtudiants: () => ({ etudiants: [] }) }))
vi.mock('../../../hooks/useRendezVous', () => ({
  useRendezVous: () => ({ rendezVous: [], loading: false, erreur: null, recharger: vi.fn() }),
}))
vi.mock('../../../hooks/useEvenementsAdmin', () => ({
  useEvenementsAdmin: () => ({ evenements: [], loading: false, recharger: vi.fn() }),
}))
vi.mock('../../../hooks/usePrestationsExternes', () => ({
  usePrestationsExternesEtablissement: () => ({ prestations: [], loading: false, erreur: null, recharger: vi.fn() }),
  usePrestationsExternes: () => ({ prestations: [], loading: false, erreur: null, recharger: vi.fn() }),
}))
vi.mock('../../../hooks/useGoogleCalendarPersonnel', () => ({
  useEvenementsGoogleCalendarPersonnel: () => ({ evenements: [], parId: new Map(), recharger: vi.fn() }),
  useEvenementsGoogleProfesseurs: () => ({ evenements: [], parId: new Map(), recharger: vi.fn() }),
}))
vi.mock('../../../context/ProfileContext', () => ({
  useProfileContext: () => ({
    profile: { id: 'admin-1', role: 'admin_etablissement' },
    session: { access_token: 'jeton-test' },
    notifications: [],
    notificationsNonLues: 0,
    marquerNotificationLue: vi.fn(),
  }),
}))
vi.mock('../../layout/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('../../../components/ui/AgendaHebdo', () => ({
  AgendaHebdo: ({ evenements }: { evenements: { id: string; titre: string }[] }) => (
    <div>{evenements.map((e) => <span key={e.id}>{e.titre}</span>)}</div>
  ),
}))

const { SeancesAdmin } = await import('../SeancesAdmin')

function afficher() {
  return render(
    <MemoryRouter>
      <SeancesAdmin />
    </MemoryRouter>,
  )
}

/* La tuile porte, outre son chiffre, son libellé et parfois une phrase d'aide : on n'en retient
   que la valeur affichée — un nombre, ou les points de suspension de l'attente. */
function valeurDuChiffre(libelle: string): string {
  const etiquette = screen.getByText(libelle)
  const texte = etiquette.parentElement?.textContent?.replace(libelle, '') ?? ''
  return texte.match(/\d+|…/)?.[0] ?? ''
}

describe('« Séances & visio » — chargement en deux temps', () => {
  it('attend l’historique avant d’annoncer un total, plutôt que d’en montrer une part', () => {
    etatHook.chargementComplet = true
    afficher()

    expect(valeurDuChiffre('Séances au total')).toContain('…')
    expect(valeurDuChiffre('Annulées')).toContain('…')
  })

  it('affiche la semaine tout de suite, sans attendre cet historique', () => {
    etatHook.chargementComplet = true
    afficher()

    /* Deux séances chargées, toutes deux dans la semaine affichée : ce chiffre-là est juste
       dès la première seconde, c'est lui qui rend l'écran utile. */
    expect(valeurDuChiffre('Cette semaine')).toBe('2')
    expect(screen.queryByText(/Vue par semaine/)).toBeTruthy()
  })

  it('donne les vrais totaux une fois l’historique arrivé', () => {
    etatHook.chargementComplet = false
    afficher()

    expect(valeurDuChiffre('Séances au total')).toBe('2')
    expect(valeurDuChiffre('Annulées')).toBe('1')
    expect(valeurDuChiffre('À venir')).toBe('1')
  })
})
