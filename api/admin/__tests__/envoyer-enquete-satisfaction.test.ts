import { beforeEach, describe, expect, it, vi } from 'vitest'

/* Enquête de satisfaction envoyée à la demande — demande client du 2026-12-04 : « dans le même
 * pop-up, on devrait pouvoir envoyer une enquête de satisfaction à un ou plusieurs étudiants du
 * professeur. »
 *
 * Ce que ce fichier garde, et qui n'est pas évident :
 *   - l'enquête posée compte plus que l'e-mail. Un courrier qui ne part pas laisse quand même
 *     l'élève capable de répondre depuis son espace, et l'administration doit l'apprendre ;
 *   - le modèle 5.1 écrit lui-même « heures » après `{{heures_suivies}}` : la variable porte un
 *     NOMBRE, pas « 12h » ;
 *   - `{{lien_questionnaire}}` est vide dans `email_variables` en production. Le moteur de
 *     substitution vide silencieusement une variable non alimentée : l'e-mail partirait en
 *     promettant un lien absent si la route ne la fournissait pas elle-même ;
 *   - un élève qui n'est pas rattaché au professeur ne peut pas être sollicité à son sujet. */

const notifications: { destinataireProfileId: string; type: string }[] = []
const emails: { reference: string; destinataires: string[]; valeurs: Record<string, string | null | undefined> }[] = []
let envoiEmailReussi = true

vi.mock('../../_lib/notifications.js', () => ({
  creerNotification: async (_c: unknown, p: { destinataireProfileId: string; type: string }) => {
    notifications.push(p)
  },
}))

vi.mock('../../_lib/templatesEmail.js', () => ({
  envoyerDepuisModele: async (_c: unknown, p: { reference: string; destinataires: string[]; valeurs: Record<string, string> }) => {
    emails.push(p)
    return envoiEmailReussi ? { envoye: true } : { envoye: false, erreur: 'Resend a refusé le message.' }
  },
}))

interface Ligne {
  [cle: string]: unknown
}

let base: Record<string, Ligne[]> = {}
const inserts: Ligne[] = []

vi.mock('../../_lib/adminAuth.js', () => ({
  AdminAuthError: class extends Error {
    status = 401
  },
  requireAdmin: async () => ({ serviceClient: clientFactice(), etablissementId: 'etab-1', profileId: 'admin-1' }),
}))

function clientFactice() {
  return {
    from(table: string) {
      const tests: ((l: Ligne) => boolean)[] = []
      const resultat = () => (base[table] ?? []).filter((l) => tests.every((t) => t(l)))
      const chainon = {
        select: () => chainon,
        eq: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] === valeur)
          return chainon
        },
        is: (colonne: string, valeur: unknown) => {
          tests.push((l) => l[colonne] === valeur)
          return chainon
        },
        in: (colonne: string, valeurs: unknown[]) => {
          tests.push((l) => valeurs.includes(l[colonne]))
          return chainon
        },
        order: () => chainon,
        range: (debut: number, fin: number) => Promise.resolve({ data: resultat().slice(debut, fin + 1), error: null }),
        maybeSingle: () => Promise.resolve({ data: resultat()[0] ?? null, error: null }),
        insert: async (valeurs: Ligne) => {
          inserts.push({ table, ...valeurs })
          ;(base[table] ??= []).push({ ...valeurs })
          return { error: null }
        },
        then: (onF: (v: { data: Ligne[]; error: null }) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve({ data: resultat(), error: null }).then(onF, onR),
      }
      return chainon
    },
  }
}

const { default: handler } = await import('../envoyer-enquete-satisfaction.js')

async function appeler(studentIds: string[], teacherId = 'prof-1') {
  const reponse = await handler(
    new Request('https://hoc.test/api/admin/envoyer-enquete-satisfaction', {
      method: 'POST',
      body: JSON.stringify({ teacherId, studentIds }),
    }),
  )
  return {
    statut: reponse.status,
    corps: (await reponse.json()) as {
      error?: string
      posees: number
      emails: number
      resultats: { studentId: string; nom: string; enquetePosee: boolean; emailEnvoye: boolean; raison?: string }[]
    },
  }
}

beforeEach(() => {
  notifications.length = 0
  emails.length = 0
  inserts.length = 0
  envoiEmailReussi = true
  base = {
    profiles: [
      { id: 'prof-1', prenom: 'Rado', nom: 'ANDRIANIRINA', status: 'approved', etablissement_id: 'etab-1', email: 'rado@test.mg' },
      { id: 'eleve-1', prenom: 'Anaïs', nom: 'RASOANAIVO', status: 'approved', etablissement_id: 'etab-1', email: 'anais@test.mg' },
      { id: 'eleve-2', prenom: 'Elody', nom: 'RABE', status: 'approved', etablissement_id: 'etab-1', email: 'elody@test.mg' },
      /* Élève d'un AUTRE professeur : aucune affectation avec prof-1. */
      { id: 'eleve-etranger', prenom: 'Tia', nom: 'RANDRIA', status: 'approved', etablissement_id: 'etab-1', email: 'tia@test.mg' },
    ],
    teacher_assignments: [
      { teacher_id: 'prof-1', student_id: 'eleve-1', date_fin: null },
      { teacher_id: 'prof-1', student_id: 'eleve-2', date_fin: null },
    ],
    sessions: [
      { id: 's1', teacher_id: 'prof-1', statut: 'terminee', duree_minutes: 90 },
      { id: 's2', teacher_id: 'prof-1', statut: 'terminee', duree_minutes: 60 },
      /* Une séance encore planifiée ne compte pas dans les heures déjà suivies. */
      { id: 's3', teacher_id: 'prof-1', statut: 'planifiee', duree_minutes: 60 },
    ],
    session_enrollments: [
      { session_id: 's1', student_id: 'eleve-1', present: true },
      { session_id: 's2', student_id: 'eleve-1', present: true },
      { session_id: 's3', student_id: 'eleve-1', present: true },
      /* eleve-2 n'a encore assisté à aucune séance de ce professeur. */
    ],
    jalons_parcours: [],
  }
})

describe('envoyer-enquete-satisfaction', () => {
  it('pose l’enquête et envoie le modèle 5.1 avec toutes ses variables alimentées', async () => {
    const { corps } = await appeler(['eleve-1'])

    expect(corps.posees).toBe(1)
    expect(corps.emails).toBe(1)

    const jalon = inserts.find((i) => i.table === 'jalons_parcours')
    expect(jalon?.jalon).toBe('ponctuel')
    expect(jalon?.teacher_id).toBe('prof-1')
    expect(jalon?.declenche_par).toBe('admin-1')
    expect(jalon?.repondu_le).toBeUndefined()

    expect(emails).toHaveLength(1)
    expect(emails[0].reference).toBe('5.1')
    expect(emails[0].destinataires).toEqual(['anais@test.mg'])
    /* Les quatre variables du modèle, aucune laissée au silence du moteur de substitution. */
    expect(emails[0].valeurs.prenom).toBe('Anaïs')
    expect(emails[0].valeurs.nom_formateur).toBe('Rado ANDRIANIRINA')
    expect(emails[0].valeurs.lien_questionnaire).toBe('https://www.harionlineclub.app/mon-espace')
    expect(emails[0].valeurs.heures_suivies).toBeTruthy()
  })

  it('compte les heures des seules séances TERMINÉES, et les écrit en nombre nu', async () => {
    await appeler(['eleve-1'])

    /* 90 + 60 minutes = 2,5 h. La séance planifiée de s3 n'entre pas dans le compte.
       « 2,5 » et non « 2h 30m » : le modèle écrit lui-même « heures » juste après. */
    expect(emails[0].valeurs.heures_suivies).toBe('2,5')
  })

  it('pose quand même l’enquête quand l’e-mail ne part pas, et dit pourquoi', async () => {
    envoiEmailReussi = false

    const { corps } = await appeler(['eleve-1'])

    expect(corps.posees).toBe(1)
    expect(corps.emails).toBe(0)
    expect(inserts.some((i) => i.table === 'jalons_parcours')).toBe(true)
    expect(notifications).toHaveLength(1)
    expect(corps.resultats[0].raison).toContain('Resend')
  })

  it('n’envoie pas un e-mail qui félicite pour zéro heure suivie', async () => {
    const { corps } = await appeler(['eleve-2'])

    /* Le modèle 5.1 ouvre sur « Vous avez déjà suivi X heures […] : félicitations pour votre
       régularité ! » — absurde à zéro. L'enquête, elle, est bien posée. */
    expect(corps.posees).toBe(1)
    expect(emails).toHaveLength(0)
    expect(corps.resultats[0].emailEnvoye).toBe(false)
    expect(corps.resultats[0].raison).toContain('Aucune heure')
  })

  it('refuse un élève qui n’est pas rattaché à ce professeur', async () => {
    const { corps } = await appeler(['eleve-1', 'eleve-etranger'])

    expect(corps.posees).toBe(1)
    const etranger = corps.resultats.find((r) => r.studentId === 'eleve-etranger')
    expect(etranger?.enquetePosee).toBe(false)
    expect(etranger?.raison).toContain('pas rattaché')
    expect(inserts.filter((i) => i.table === 'jalons_parcours')).toHaveLength(1)
  })

  it('traite plusieurs élèves d’un seul envoi', async () => {
    const { corps } = await appeler(['eleve-1', 'eleve-2'])

    expect(corps.posees).toBe(2)
    expect(notifications.map((n) => n.destinataireProfileId).sort()).toEqual(['eleve-1', 'eleve-2'])
    expect(notifications.every((n) => n.type === 'enquete_parcours')).toBe(true)
  })

  it('refuse un appel sans destinataire', async () => {
    const { statut, corps } = await appeler([])

    expect(statut).toBe(400)
    expect(corps.error).toContain('requis')
    expect(inserts).toEqual([])
  })
})
