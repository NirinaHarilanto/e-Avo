import { describe, expect, it, vi, beforeEach } from 'vitest'

/* Reprise de l'émargement d'une séance DÉJÀ CLÔTURÉE — demande client du 2026-12-04 : « leur
   présence soit modifiable par le professeur concerné et l'admin même si la séance est clôturée.
   Si la modification survient après la clôture, il faudrait que les modifications soient prises en
   compte dans toute l'application HOC ».
 *
 * Ce que ces tests verrouillent, et pourquoi chacun :
 *   — le grand livre est RÉCONCILIÉ, pas empilé : une ligne de débit par élève qui doit l'heure,
 *     jamais un débit suivi d'un contre-débit pour la même séance (tout relevé par séance en
 *     hériterait) ;
 *   — la règle du débit est celle de la clôture, relue : vague et « absence comptabilisée » (0085)
 *     débitent tout le monde, et une case décochée n'y change donc aucune heure ;
 *   — le crédit du professeur ne bouge JAMAIS : le cours a été donné ;
 *   — un autre professeur que celui de la séance est refusé (un élève en a plusieurs depuis 0138). */

let roles: string[] = ['professeur']
vi.mock('../../_lib/teacherAuth.js', () => ({
  requireTeacherOrAdmin: vi.fn(async (..._args: unknown[]) => ({
    serviceClient: clientFactice(),
    profileId: 'prof-1',
    etablissementId: 'etab-1',
    roles,
  })),
  TeacherAuthError: class TeacherAuthError extends Error {
    status: number
    constructor(status: number, message: string) {
      super(message)
      this.status = status
    }
  },
}))

const notifierParticipantsSeance = vi.fn(async (..._args: unknown[]) => {})
vi.mock('../../_lib/notifications.js', () => ({
  notifierParticipantsSeance: (...args: unknown[]) => notifierParticipantsSeance(...args),
}))

let profilsDuo: Record<string, string | null> = {}
vi.mock('../../_lib/duo.js', () => ({
  /* Le principal porte le forfait du binôme (0054) : le secondaire se replie sur lui. */
  replierBinomesDuo: vi.fn(async (_c: unknown, studentIds: string[]) => [
    ...new Set(studentIds.map((id) => profilsDuo[id] ?? id)),
  ]),
  estBinomeDuo: vi.fn(async (_c: unknown, studentIds: string[]) => {
    if (studentIds.length !== 2) return false
    const [a, b] = studentIds
    return profilsDuo[a] === b || profilsDuo[b] === a
  }),
}))

type Ligne = Record<string, unknown>

let seanceRetournee: Ligne | null = null
let inscriptionsEnBase: Ligne[] = []
let decisionsEnBase: Ligne[] = []
let lignesLedger: Ligne[] = []

let emargementsEcrits: Ligne[] = []
let ledgerInsere: Ligne[] = []
let ledgerSupprime: string[] = []
let historiqueInsere: Ligne[] = []

function clientFactice() {
  return {
    from(table: string) {
      if (table === 'sessions') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: seanceRetournee, error: null }) }) }),
        }
      }
      if (table === 'session_enrollments') {
        return {
          select: () => ({ eq: async () => ({ data: inscriptionsEnBase, error: null }) }),
          update: (valeurs: Ligne) => ({
            eq: (_c1: string, _v1: string) => ({
              eq: async (_c2: string, studentId: string) => {
                emargementsEcrits.push({ studentId, ...valeurs })
                return { error: null }
              },
            }),
          }),
        }
      }
      if (table === 'session_modifications') {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ limit: async () => ({ data: decisionsEnBase, error: null }) }) }) }),
          insert: async (ligne: Ligne) => {
            historiqueInsere.push(ligne)
            return { error: null }
          },
        }
      }
      if (table === 'hour_ledger') {
        return {
          select: () => ({ eq: () => ({ eq: async () => ({ data: lignesLedger, error: null }) }) }),
          delete: () => ({
            in: async (_colonne: string, ids: string[]) => {
              ledgerSupprime = ids
              return { error: null }
            },
          }),
          insert: async (lignes: Ligne[]) => {
            ledgerInsere = lignes
            return { error: null }
          },
        }
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: async (_colonne: string, ids: string[]) => ({
              data: ids.map((id) => ({ id, prenom: id.toUpperCase(), nom: 'Élève' })),
              error: null,
            }),
          }),
        }
      }
      throw new Error('table inattendue dans ce test : ' + table)
    },
  }
}

const { default: handler } = await import('../corriger-presence.js')

function requete(corps: Record<string, unknown>) {
  return new Request('https://exemple.test/api/professeur/corriger-presence', {
    method: 'POST',
    body: JSON.stringify(corps),
  })
}

const seanceTerminee = (extra: Ligne = {}): Ligne => ({
  id: 'seance-1',
  teacher_id: 'prof-1',
  statut: 'terminee',
  etablissement_id: 'etab-1',
  debut: '2026-12-04T07:00:00.000Z',
  duree_minutes: 60,
  type: 'individuel',
  cohort_id: null,
  ...extra,
})

beforeEach(() => {
  roles = ['professeur']
  profilsDuo = {}
  seanceRetournee = seanceTerminee()
  inscriptionsEnBase = []
  decisionsEnBase = []
  lignesLedger = []
  emargementsEcrits = []
  ledgerInsere = []
  ledgerSupprime = []
  historiqueInsere = []
  notifierParticipantsSeance.mockClear()
})

describe('api/professeur/corriger-presence — droits et état de la séance', () => {
  it('refuse un professeur qui n’est pas celui de la séance', async () => {
    seanceRetournee = seanceTerminee({ teacher_id: 'prof-2' })
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    expect(reponse.status).toBe(403)
    expect(emargementsEcrits).toEqual([])
  })

  it('laisse l’admin corriger la séance d’un autre', async () => {
    roles = ['admin_etablissement']
    seanceRetournee = seanceTerminee({ teacher_id: 'prof-2' })
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    expect(reponse.status).toBe(200)
    expect(emargementsEcrits).toEqual([{ studentId: 'e1', present: false }])
    expect(historiqueInsere[0]?.modifie_par_est_admin).toBe(true)
  })

  it('refuse une séance encore planifiée : elle se clôture, elle ne se corrige pas', async () => {
    seanceRetournee = seanceTerminee({ statut: 'planifiee' })
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    expect(reponse.status).toBe(409)
  })

  it('ignore un élève qui n’est pas inscrit à la séance', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    const reponse = await handler(
      requete({ sessionId: 'seance-1', presences: [{ studentId: 'intrus', present: false }] }),
    )
    expect(reponse.status).toBe(400)
    expect(emargementsEcrits).toEqual([])
  })

  it('refuse un émargement identique à celui déjà enregistré', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: true }] }))
    expect(reponse.status).toBe(400)
    expect(emargementsEcrits).toEqual([])
  })
})

describe('api/professeur/corriger-presence — répercussion sur les heures', () => {
  it('rend l’heure au forfait quand un présent devient absent', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    const corps = (await reponse.json()) as Record<string, unknown>
    expect(reponse.status).toBe(200)
    expect(ledgerSupprime).toEqual(['l1'])
    expect(ledgerInsere).toEqual([])
    expect(corps.heuresRetirees).toBe(1)
    expect(corps.heuresAjoutees).toBe(0)
    expect(notifierParticipantsSeance).toHaveBeenCalledTimes(1)
  })

  it('décompte l’heure quand un absent devient présent, à la durée de LA SÉANCE', async () => {
    seanceRetournee = seanceTerminee({ duree_minutes: 90 })
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: false }]
    lignesLedger = []
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: true }] }))
    const corps = (await reponse.json()) as Record<string, unknown>
    expect(reponse.status).toBe(200)
    expect(ledgerSupprime).toEqual([])
    expect(ledgerInsere).toEqual([
      {
        etablissement_id: 'etab-1',
        session_id: 'seance-1',
        student_id: 'e1',
        type_ecriture: 'debit_etudiant',
        heures: 1.5,
        type_facturation: 'individuel',
      },
    ])
    expect(corps.heuresAjoutees).toBe(1.5)
  })

  /* Le défaut qu'on ne verrait qu'en lisant le grand livre : empiler un contre-débit laisserait
     DEUX lignes pour une seule heure de cours, et tout relevé par séance les compterait deux
     fois. La correction porte sur la cause, le grand livre doit dire la vérité de cette séance. */
  it('ne laisse qu’une ligne de débit par élève qui doit l’heure', async () => {
    inscriptionsEnBase = [
      { id: 'i1', student_id: 'e1', present: true },
      { id: 'i2', student_id: 'e2', present: false },
    ]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    await handler(
      requete({
        sessionId: 'seance-1',
        presences: [
          { studentId: 'e1', present: false },
          { studentId: 'e2', present: true },
        ],
      }),
    )
    expect(ledgerSupprime).toEqual(['l1'])
    expect(ledgerInsere.map((l) => l.student_id)).toEqual(['e2'])
  })

  it('ne touche à aucune heure sur une séance de vague : le groupe avance ensemble', async () => {
    seanceRetournee = seanceTerminee({ cohort_id: 'vague-1', type: 'collectif' })
    inscriptionsEnBase = [
      { id: 'i1', student_id: 'e1', present: true },
      { id: 'i2', student_id: 'e2', present: true },
    ]
    lignesLedger = [
      { id: 'l1', student_id: 'e1', heures: 1 },
      { id: 'l2', student_id: 'e2', heures: 1 },
    ]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    const corps = (await reponse.json()) as Record<string, unknown>
    expect(reponse.status).toBe(200)
    expect(emargementsEcrits).toEqual([{ studentId: 'e1', present: false }])
    expect(ledgerSupprime).toEqual([])
    expect(ledgerInsere).toEqual([])
    expect(corps.heuresInchangees).toBe(true)
    /* Aucune heure n'a bougé : prévenir tout le monde ne serait que du bruit. */
    expect(notifierParticipantsSeance).not.toHaveBeenCalled()
  })

  /* La décision prise à la clôture (0085) n'est pas révoquée par une correction d'émargement :
     elle a été prise une fois, justificatif à l'appui. */
  it('ne rend pas l’heure quand l’absence avait été comptabilisée à la clôture', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    decisionsEnBase = [{ type_modification: 'absence_comptabilisee' }]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    const reponse = await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }] }))
    const corps = (await reponse.json()) as Record<string, unknown>
    expect(reponse.status).toBe(200)
    expect(ledgerSupprime).toEqual([])
    expect(corps.heuresInchangees).toBe(true)
  })

  /* Un binôme DUO partage UN forfait (0054) : l'heure se débite sur le principal. Rendre son
     heure au secondaire ne doit pas supprimer la ligne du principal, qui suit toujours le cours. */
  it('replie le binôme DUO sur son principal', async () => {
    profilsDuo = { e2: 'e1' }
    inscriptionsEnBase = [
      { id: 'i1', student_id: 'e1', present: true },
      { id: 'i2', student_id: 'e2', present: true },
    ]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e2', present: false }] }))
    expect(ledgerSupprime).toEqual([])
    expect(ledgerInsere).toEqual([])
    /* L'émargement du secondaire, lui, est bien corrigé : son assiduité est fausse, pas ses heures. */
    expect(emargementsEcrits).toEqual([{ studentId: 'e2', present: false }])
  })

  it('n’écrit jamais de crédit professeur : le cours a été donné', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: false }]
    await handler(requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: true }] }))
    expect(ledgerInsere.every((l) => l.type_ecriture === 'debit_etudiant')).toBe(true)
  })

  it('laisse une trace nominative dans l’historique de la séance', async () => {
    inscriptionsEnBase = [{ id: 'i1', student_id: 'e1', present: true }]
    lignesLedger = [{ id: 'l1', student_id: 'e1', heures: 1 }]
    await handler(
      requete({ sessionId: 'seance-1', presences: [{ studentId: 'e1', present: false }], justificatif: 'Erreur de pointage' }),
    )
    expect(historiqueInsere).toHaveLength(1)
    expect(historiqueInsere[0]?.type_modification).toBe('presence_corrigee')
    expect(historiqueInsere[0]?.justificatif).toBe('E1 Élève : absent(e). Motif : Erreur de pointage')
    expect(historiqueInsere[0]?.modifie_par).toBe('prof-1')
  })
})
