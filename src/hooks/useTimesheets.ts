import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database.types'
import { chargerProfilsEtablissement } from '../lib/profilsEtablissement'
import { LIBELLE_TYPE_PRESTATION } from '../lib/prestationsExternes'
import { lireToutesLesLignes, PAGES_SIMULTANEES, TAILLE_PAGE } from '../lib/requetesParLots'
import { useCacheRequete } from './useCacheRequete'

type Timesheet = Database['public']['Tables']['timesheets']['Row']
type BonusProfesseur = Database['public']['Tables']['bonus_professeur']['Row']
type PrestationExtra = Database['public']['Tables']['prestations_extra']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export interface TimesheetAvecProfesseur {
  timesheet: Timesheet
  professeur: Pick<Profile, 'id' | 'prenom' | 'nom' | 'taux_horaire_individuel' | 'taux_horaire_duo' | 'taux_horaire_collectif'> | null
  /* Bonus figurant sur ce relevé (0162) — ceux qu'il a portés s'il est validé, ceux encore en
     attente du professeur sinon. Voir le calcul dans le hook. */
  bonus: BonusProfesseur[]
  /* Prestations « Extra » figurant sur ce relevé (0163), même règle que les bonus : celles
     qu'il a portées s'il est validé, celles encore dues sinon. */
  extras: PrestationExtra[]
}

/* TimeSheets visibles par l'utilisateur (0081) : tous ceux de l'établissement pour l'admin, les
   siens pour un professeur — c'est la RLS qui tranche. Plus récents d'abord, soumis en tête. */
export function useTimesheets(cleSuffixe: string | undefined) {
  const { valeur, loading, erreur, recharger } = useCacheRequete(cleSuffixe && `timesheets-${cleSuffixe}`, async () => {
    /* Les profils partent EN MÊME TEMPS que les TimeSheets (optimisation du 2026-10-13) : les
       nommer demandait d'attendre les TimeSheets, soit deux allers-retours successifs au lieu d'un
       — voir lib/profilsEtablissement.ts. Pas de filtre sur `status` ici, volontairement : le nom
       d'un professeur supprimé doit rester lisible sur ses anciens TimeSheets. */
    const [{ data, error }, profilsTous, { data: tousBonus }, { data: tousExtras }] = await Promise.all([
      supabase.from('timesheets').select('*').order('soumis_le', { ascending: false }),
      chargerProfilsEtablissement(),
      /* Bonus (0162) : partent avec le reste plutôt qu'après, même raison que les profils —
         les attacher au relevé n'a aucune dépendance sur son contenu. La RLS borne déjà la
         lecture (l'admin voit ceux de son établissement, un professeur les siens). */
      supabase.from('bonus_professeur').select('*').order('accorde_le'),
      supabase.from('prestations_extra').select('*').order('date_prestation'),
    ])
    if (error) throw new Error(error.message)
    const parId = new Map(profilsTous.map((p) => [p.id, p]))
    const bonus = tousBonus ?? []
    const extras = tousExtras ?? []
    const ordre = { soumis: 0, refuse: 1, valide: 2 } as const
    return (data ?? [])
      .map((timesheet) => ({
        timesheet,
        professeur: parId.get(timesheet.teacher_id) ?? null,
        /* Lesquels figurent sur CE relevé : une fois validé, ceux qu'il a réellement portés ;
           tant qu'il attend, ceux encore en attente du professeur — un aperçu de ce que la
           validation y ajoutera. Sans cette distinction, un relevé validé en janvier afficherait
           les bonus accordés depuis, et son total ne correspondrait plus à la facture émise. */
        bonus: bonus.filter((b) =>
          timesheet.statut === 'valide'
            ? b.timesheet_id === timesheet.id
            : b.teacher_id === timesheet.teacher_id && b.teacher_payment_id === null,
        ),
        /* Même règle, à une condition près : seule une prestation VALIDÉE est due. Une
           prestation planifiée est convenue mais pas encore reconnue — l'afficher sur un relevé
           en attente annoncerait un montant que l'admin n'a pas arrêté. */
        extras: extras.filter((e) =>
          timesheet.statut === 'valide'
            ? e.timesheet_id === timesheet.id
            : e.teacher_id === timesheet.teacher_id && e.statut === 'validee' && e.teacher_payment_id === null,
        ),
      }))
      .sort((a, b) => ordre[a.timesheet.statut] - ordre[b.timesheet.statut])
  })
  return { timesheets: valeur ?? [], loading, erreur, recharger }
}

export interface HeureDeclarable {
  id: string
  heures: number
  /* Null pour une prestation externe (0131), qui n'a pas de séance. */
  sessionId: string | null
  debut: string | null
  /* Les élèves de la séance, ou « Corporate · <client> » pour une prestation externe : c'est
     l'intitulé affiché sur la ligne à déclarer. */
  eleves: string
  /* Type figé à la clôture (0126) — null pour une écriture antérieure, traitée comme
     'individuel' par src/lib/remuneration.ts. */
  typeFacturation: string | null
}

/* Heures clôturées d'un professeur, ni payées ni déjà déclarées sur un TimeSheet en cours. */
export function useHeuresDeclarables(teacherId: string | undefined) {
  const { valeur, loading, recharger } = useCacheRequete(teacherId && `heures-declarables-${teacherId}`, async () => {
    /* TOUT part ensemble (optimisation du 2026-10-13). C'étaient trois vagues successives — les
       écritures d'heures, puis les séances et inscriptions portant leurs identifiants, puis les
       profils des élèves ainsi trouvés : trois attentes alors que les séances et inscriptions du
       professeur sont déjà bornées par leurs policies (0009). Le filtrage par identifiant de
       séance se fait désormais en mémoire, pour un résultat identique. */
    const [{ data: ecritures }, { data: toutesSeances }, { data: toutesInscriptions }, profilsTous] = await Promise.all([
      supabase
        .from('hour_ledger')
        .select('id, heures, session_id, prestation_externe_id, type_facturation')
        .eq('teacher_id', teacherId as string)
        .eq('type_ecriture', 'credit_professeur')
        .is('teacher_payment_id', null)
        .is('timesheet_id', null),
      /* Page par page (voir lireToutesLesLignes) : non filtrées, elles étaient tronquées à 1000
         lignes sur 1337 et 1739 le 2026-12-04. Une séance manquante ici, et c'est une ligne du
         relevé d'heures du professeur qui perd sa date ou ses élèves — sur le document qui sert
         à le payer. */
      lireToutesLesLignes(
        (debut, fin) => supabase.from('sessions').select('id, debut').order('id').range(debut, fin),
        TAILLE_PAGE,
        PAGES_SIMULTANEES,
      ),
      lireToutesLesLignes(
        (debut, fin) =>
          supabase.from('session_enrollments').select('session_id, student_id').order('session_id').order('student_id').range(debut, fin),
        TAILLE_PAGE,
        PAGES_SIMULTANEES,
      ),
      chargerProfilsEtablissement(),
    ])
    if ((ecritures ?? []).length === 0) return [] as HeureDeclarable[]

    /* Deux origines possibles depuis 0131 : une séance HOC, ou une prestation externe (corporate,
       chat & chill). Les deux se déclarent sur le même relevé — c'est précisément ce que la
       demande du 2026-10-19 attend. */
    const sessionIds = new Set((ecritures ?? []).map((e) => e.session_id).filter((id): id is string => id !== null))
    const prestationIds = [
      ...new Set((ecritures ?? []).map((e) => e.prestation_externe_id).filter((id): id is string => id !== null)),
    ]
    const { data: prestations } = prestationIds.length
      ? await supabase.from('prestations_externes').select('id, debut, type, client').in('id', prestationIds)
      : { data: [] as { id: string; debut: string; type: 'corporate' | 'chat_chill'; client: string }[] }
    const prestationParId = new Map((prestations ?? []).map((p) => [p.id, p]))

    const seances = (toutesSeances ?? []).filter((s) => sessionIds.has(s.id))
    const inscriptions = (toutesInscriptions ?? []).filter((i) => sessionIds.has(i.session_id))
    const nom = new Map(profilsTous.map((e) => [e.id, [e.prenom, e.nom].filter(Boolean).join(' ')]))
    const debut = new Map((seances ?? []).map((s) => [s.id, s.debut]))
    return (ecritures ?? [])
      .map((e) => {
        const prestation = e.prestation_externe_id ? prestationParId.get(e.prestation_externe_id) : null
        return {
          id: e.id,
          heures: Number(e.heures),
          sessionId: e.session_id,
          debut: prestation ? prestation.debut : e.session_id ? (debut.get(e.session_id) ?? null) : null,
          eleves: prestation
            ? `${LIBELLE_TYPE_PRESTATION[prestation.type]} · ${prestation.client}`
            : (inscriptions ?? [])
                .filter((i) => i.session_id === e.session_id)
                .map((i) => nom.get(i.student_id) ?? 'Élève')
                .join(', '),
          typeFacturation: e.type_facturation,
        }
      })
      .sort((a, b) => (a.debut ?? '').localeCompare(b.debut ?? ''))
  })
  return { heures: valeur ?? [], loading, recharger }
}
