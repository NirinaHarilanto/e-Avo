import { useCallback, useEffect, useMemo, useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { useNavigate } from 'react-router-dom'
import { AdminLayout } from '../layout/AdminLayout'
import { useProfileContext } from '../../context/ProfileContext'
import { useCohortes } from '../../hooks/useCohortes'
import { nomVagueSeul, trierVaguesChronologiquement } from '../../lib/cohortes'
import { useCohortClasses } from '../../hooks/useCohortClasses'
import { useProfesseurs } from '../../hooks/useProfesseurs'
import { useEtablissement } from '../../hooks/useEtablissement'
import { supabase } from '../../lib/supabaseClient'
import { initiales } from '../etudiants/DossierEtudiantVue'
import { TagAucunCoursPlanifie } from '../etudiants/CarteListeEtudiant'
import type { Database, StatutCohorte, NiveauClasse, CreneauClasse } from '../../types/database.types'
import { LABEL_NIVEAU_CLASSE, libelleCreneau, COULEUR_NIVEAU_CLASSE, CAPACITE_MIN_CLASSE, CAPACITE_MAX_CLASSE, periodeClasse } from '../../lib/classesCollectif'
import { useCreneauxClasses } from '../../hooks/useCreneauxClasses'
import { useClassesAvecMembres } from '../../hooks/useClassesAvecMembres'
import { niveauDefinitif } from '../../lib/niveauEtudiant'
import { EnTetePage } from '../ui/EnTetePage'
import { GrilleStats, Stat } from '../ui/Stat'
import { EtatVide } from '../ui/EtatVide'
import { EtatChargement, MessageErreur } from '../ui/Etats'
import { boutonPrimaireStyle, boutonSecondaireStyle, boutonDangerStyle } from '../ui/Boutons'
import { Icone } from '../ui/Icones'
import { Champ, champStyle, etiquetteStyle } from '../ui/Champ'
import { Onglets } from '../ui/Onglets'
import { Modale } from '../ui/Modale'
import { ListeChoix } from '../ui/ListeChoix'
import { ChampSelectionPersonnes } from '../ui/ChampSelectionPersonnes'
import { useEtudiantsForfaitTermine } from '../../hooks/useEtudiantsForfaitTermine'
import { PanneauPlanningClasse } from '../shared/PanneauPlanningClasse'
import { formaterHeures } from '../../lib/heures'
import { heuresDeLaClasse } from '../../lib/heuresCollectif'
import { SessionsOraleAdmin } from './SessionsOraleAdmin'
import { SuiviCollectifAdmin } from './SuiviCollectifAdmin'
import { QuizPositionnementAdmin } from './QuizPositionnementAdmin'
import { ChampDate } from '../ui/ChampDate'
import { PhotoOuInitiales } from '../ui/PhotoOuInitiales'

type Cohort = Database['public']['Tables']['cohorts']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']
type CohortClassRow = Database['public']['Tables']['cohort_classes']['Row']

const LABELS_STATUT: Record<StatutCohorte, string> = { a_venir: 'À venir', en_cours: 'En cours', terminee: 'Terminée' }

export function CohortesAdmin() {
  const { profile } = useProfileContext()
  const { cohortes, loading, erreur, recharger } = useCohortes()
  const [formulaireOuvert, setFormulaireOuvert] = useState(false)
  // Onglet par défaut : « Vagues » (demande client du 2026-10-30, « quand on clique sur cours
  // collectif, il faudrait afficher en premier l'onglet vague »).
  const [onglet, setOnglet] = useState<'vagues' | 'suivi' | 'sessionOrale' | 'quiz'>('vagues')

  /* Par ordre chronologique, la plus ancienne en tête — demande client du 2026-10-10, précisée le
     2026-10-29 devant les vraies vagues (voir le commentaire de trierVaguesChronologiquement). La
     requête de useCohortes() garde son tri `date_debut` brut (simple, stable) ; ce tri-ci est
     celui qui s'affiche réellement. */
  const vaguesTriees = useMemo(() => trierVaguesChronologiquement(cohortes), [cohortes])

  return (
    <AdminLayout actif="Cours collectifs">
      <EnTetePage
        compact
        titre="Cours collectifs"
        actions={
          onglet === 'vagues' && (
            <button onClick={() => setFormulaireOuvert((v) => !v)} className="btn-shine" style={boutonPrimaireStyle}>
              <Icone nom="plus" taille={15} />
              {formulaireOuvert ? 'Fermer' : 'Nouvelle vague'}
            </button>
          )
        }
      />

      <div style={{ marginBottom: 16 }}>
        <Onglets
          etiquette="Section"
          actif={onglet}
          onChange={setOnglet}
          compact
          onglets={[
            { value: 'vagues', label: 'Vagues', compteur: cohortes.length },
            /* Juste après Vagues : c'est la lecture par PERSONNE du même parcours, celle qu'on
               consulte pour savoir qui reste en route (demande client du 2026-10-11). */
            { value: 'suivi', label: 'Suivi des candidats' },
            { value: 'sessionOrale', label: 'Session orale' },
            { value: 'quiz', label: 'Quiz de positionnement' },
          ]}
        />
      </div>

      {onglet === 'suivi' ? (
        <SuiviCollectifAdmin />
      ) : onglet === 'sessionOrale' ? (
        <SessionsOraleAdmin />
      ) : onglet === 'quiz' ? (
        <>
          <QuizPositionnementAdmin />
        </>
      ) : (
        <>
      {formulaireOuvert && profile && (
        <CreerVague
          etablissementId={profile.etablissement_id}
          onAnnuler={() => setFormulaireOuvert(false)}
          onEnregistre={() => {
            setFormulaireOuvert(false)
            recharger()
          }}
        />
      )}

      {loading ? (
        <EtatChargement lignes={3} hauteur={76} />
      ) : erreur ? (
        <MessageErreur>{erreur}</MessageErreur>
      ) : cohortes.length === 0 ? (
        <EtatVide
          icone="vagues"
          titre="Aucune vague paramétrée"
          description="Créez une première vague pour pouvoir y inscrire des étudiants en cours collectif. Sans vague, seuls les programmes individuels et en duo sont proposés dans les dossiers étudiants."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <GrilleStats min={160} compact>
            <Stat compact libelle="Vagues" valeur={cohortes.length} ton="or" />
            <Stat compact libelle="En cours" valeur={cohortes.filter((c) => c.statut === 'en_cours').length} ton="teal" />
            <Stat compact libelle="À venir" valeur={cohortes.filter((c) => c.statut === 'a_venir').length} ton="bleu" />
            <Stat compact libelle="Terminées" valeur={cohortes.filter((c) => c.statut === 'terminee').length} ton="neutre" />
          </GrilleStats>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {vaguesTriees.map((c) => (
              <LigneVague key={c.id} cohorte={c} onChange={recharger} />
            ))}
          </div>
        </div>
      )}
        </>
      )}
    </AdminLayout>
  )
}

interface CreerVagueProps {
  etablissementId: string
  onAnnuler: () => void
  onEnregistre: () => void
  /* Présent en mode modification : préremplit le formulaire et bascule l'enregistrement vers
     une mise à jour de la vague existante plutôt qu'une création. Les élèves déjà inscrits ne
     sont pas affectés par ce changement. */
  vague?: Cohort
}

function CreerVague({ etablissementId, onAnnuler, onEnregistre, vague }: CreerVagueProps) {
  const { profile } = useProfileContext()
  const { professeurs } = useProfesseurs()
  const etablissement = useEtablissement(etablissementId)
  const [nom, setNom] = useState(vague?.nom ?? '')
  const [dateDebut, setDateDebut] = useState(vague?.date_debut ?? '')
  const [dateFin, setDateFin] = useState(vague?.date_fin ?? '')
  const [capaciteMax, setCapaciteMax] = useState<number | ''>(vague?.capacite_max ?? '')
  const [teacherId, setTeacherId] = useState(vague?.teacher_id ?? '')
  const [heuresForfait, setHeuresForfait] = useState<number | ''>(vague?.heures_forfait ?? '')
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const enModification = !!vague
  const forfaitParDefaut = etablissement?.heures_forfait_collectif ?? 32

  async function enregistrer() {
    if ((!profile && !enModification) || !nom || !dateDebut || !dateFin) return
    setEnCours(true)
    setErreur(null)

    const champs = {
      nom,
      date_debut: dateDebut,
      date_fin: dateFin,
      capacite_max: capaciteMax === '' ? null : capaciteMax,
      teacher_id: teacherId || null,
      heures_forfait: heuresForfait === '' ? null : heuresForfait,
    }
    const { error } = enModification
      ? await supabase.from('cohorts').update(champs).eq('id', vague.id)
      : await supabase.from('cohorts').insert({
          ...champs,
          etablissement_id: etablissementId,
          created_by_profile_id: profile!.id,
        })

    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    onEnregistre()
  }

  return (
    <div className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14, marginBottom: enModification ? 0 : 18 }}>
      <h3 style={{ fontSize: 16, color: 'var(--ink)' }}>{enModification ? `Modifier « ${vague.nom} »` : 'Nouvelle vague'}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Nom de la vague</label>
          <input placeholder="Ex. Vague Anglais A1 — Automne" value={nom} onChange={(e) => setNom(e.target.value)} style={champStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Date de début</label>
          <ChampDate type="date" value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} style={champStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Date de fin</label>
          <ChampDate type="date" value={dateFin} onChange={(e) => setDateFin(e.target.value)} style={champStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Capacité max (optionnel)</label>
          <input
            type="number"
            min={1}
            value={capaciteMax}
            onChange={(e) => setCapaciteMax(e.target.value === '' ? '' : Number(e.target.value))}
            style={champStyle}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Professeur (repli historique)</label>
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} style={champStyle}>
            <option value="">À désigner plus tard</option>
            {professeurs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.prenom} {p.nom}
              </option>
            ))}
          </select>
          <span style={{ fontSize: 11, color: 'var(--muted-2)', lineHeight: 1.45 }}>
            Ignoré dès que la vague a au moins une classe de niveau (voir plus bas) : chaque classe a alors son propre
            professeur.
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>Forfait d’heures par étudiant</label>
          <input
            type="number"
            min={1}
            placeholder={`${forfaitParDefaut} h (valeur de l’établissement)`}
            value={heuresForfait}
            onChange={(e) => setHeuresForfait(e.target.value === '' ? '' : Number(e.target.value))}
            style={champStyle}
          />
          <span style={{ fontSize: 11, color: 'var(--muted-2)', lineHeight: 1.45 }}>
            Laissez vide pour reprendre les {forfaitParDefaut} h paramétrées pour l’établissement. La dernière heure est
            consacrée à l’évaluation de l’étudiant.
          </span>
        </div>
      </div>
      {erreur && <p style={{ color: 'var(--danger)', fontSize: 13 }}>{erreur}</p>}
      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={onAnnuler} style={{ flexGrow: 1, fontSize: 13, padding: 11, borderRadius: 999, border: '1px solid var(--border)', background: 'transparent', color: 'var(--ink-2)', cursor: 'pointer' }}>
          Annuler
        </button>
        <button
          onClick={enregistrer}
          disabled={enCours || !nom || !dateDebut || !dateFin}
          className="btn-shine"
          style={{ flexGrow: 1, background: 'var(--accent-gradient)', color: '#1b1510', opacity: enCours || !nom || !dateDebut || !dateFin ? 0.6 : 1 }}
        >
          {enCours ? 'Enregistrement…' : enModification ? 'Enregistrer les modifications' : 'Créer la vague'}
        </button>
      </div>
    </div>
  )
}

function LigneVague({ cohorte, onChange }: { cohorte: Cohort; onChange: () => void }) {
  const { professeurs } = useProfesseurs()
  const etablissement = useEtablissement(cohorte.etablissement_id)
  const { classes, loading: chargementClasses, recharger: rechargerClasses } = useCohortClasses(cohorte.id)
  const [ouverte, setOuverte] = useState(false)
  const [edition, setEdition] = useState(false)
  const [listeInscritsOuverte, setListeInscritsOuverte] = useState(false)
  const [inscrits, setInscrits] = useState<Profile[] | null>(null)
  // Niveau à afficher à côté de chaque inscrit (demande client du 2026-09-24) : celui déterminé
  // à l'oral (diagnostic_calls.niveau_evalue, saisi à la conversion) prime sur celui du quiz
  // écrit (test_positionnement_inscriptions.niveau_estime) s'il existe, sinon on retombe dessus.
  const [niveauxInscrits, setNiveauxInscrits] = useState<Map<string, string>>(new Map())
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const navigate = useNavigate()

  const professeurVague = professeurs.find((p) => p.id === cohorte.teacher_id) ?? null
  const forfaitVague = cohorte.heures_forfait ?? etablissement?.heures_forfait_collectif ?? 32

  async function basculerDetail() {
    if (ouverte) {
      setOuverte(false)
      return
    }
    setOuverte(true)
    chargerInscrits()
  }

  async function voirTousLesEleves() {
    setListeInscritsOuverte(true)
    chargerInscrits()
  }

  async function chargerInscrits() {
    if (inscrits !== null) return
    const { data } = await supabase
      .from('cohort_enrollments')
      .select('student_id')
      .eq('cohort_id', cohorte.id)
    const studentIds = (data ?? []).map((r) => r.student_id)
    if (studentIds.length === 0) {
      setInscrits([])
      return
    }
    // Un élève supprimé garde son inscription à la vague — exclu ici pour ne plus apparaître
    // dans le détail d'une cohorte (demande client du 2026-09-23).
    const { data: profiles } = await supabase.from('profiles').select('*').in('id', studentIds).neq('status', 'suspended')
    setInscrits(profiles ?? [])

    // Même calcul que DossierEtudiantVue.tsx/useDossierEtudiant.ts (niveauDefinitif) — demande
    // client du 2026-09-24 : un niveau différent entre « Étudiants » et « Cours collectifs » pour
    // le même élève. Le quiz écrit (test_positionnement_inscriptions.niveau_estime) n'entre PLUS
    // dans ce calcul : c'est une estimation automatique, jamais validée par l'admin, elle ne doit
    // pas se faire passer pour le niveau définitif.
    //
    // Trié par `created_at`, PAS par `date_appel` : l'inscription à un créneau de test oral crée
    // automatiquement un diagnostic_calls « provisoire » (niveau du quiz écrit, date_appel = date
    // du créneau — potentiellement future) AVANT même que l'oral n'ait eu lieu. Si l'admin fait
    // ensuite l'oral et convertit plus tôt que la date du créneau initialement réservé (candidat
    // reçu en avance, créneau annulé...), trier par date_appel ferait gagner à tort ce niveau
    // provisoire sur celui réellement déterminé à l'oral — bug constaté le 2026-09-24 sur un
    // élève converti avant la date de son créneau. `created_at`, lui, reflète l'ordre réel des
    // événements : la conversion (donc l'entrée de l'admin) arrive toujours après l'inscription
    // au créneau qui l'a précédée.
    const prospectIds = [...new Set((profiles ?? []).map((p) => p.prospect_id).filter((id): id is string => !!id))]
    const [{ data: diagnostics }, { data: reevaluations }] = await Promise.all([
      prospectIds.length > 0
        ? supabase.from('diagnostic_calls').select('prospect_id, niveau_evalue, created_at').in('prospect_id', prospectIds).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] as { prospect_id: string; niveau_evalue: string | null; created_at: string }[] }),
      supabase.from('niveau_evaluations').select('student_id, niveau, date_evaluation').in('student_id', studentIds).order('date_evaluation', { ascending: true }),
    ])
    const diagParProspect = new Map<string, string>()
    for (const diagnostic of diagnostics ?? []) {
      /* `prospect_id` est devenu facultatif (0158) : un diagnostic peut porter sur un étudiant
         créé à la main. Cette carte-ci n'indexe que les prospects, les autres lignes ne la
         concernent pas. */
      if (diagnostic.prospect_id && diagnostic.niveau_evalue && !diagParProspect.has(diagnostic.prospect_id)) {
        diagParProspect.set(diagnostic.prospect_id, diagnostic.niveau_evalue)
      }
    }
    const reevaluationsParEtudiant = new Map<string, { niveau: string }[]>()
    for (const reevaluation of reevaluations ?? []) {
      const liste = reevaluationsParEtudiant.get(reevaluation.student_id) ?? []
      liste.push({ niveau: reevaluation.niveau })
      reevaluationsParEtudiant.set(reevaluation.student_id, liste)
    }
    const niveauParEtudiant = new Map<string, string>()
    for (const p of profiles ?? []) {
      const diagnostic = p.prospect_id ? { niveau_evalue: diagParProspect.get(p.prospect_id) ?? null } : null
      const niveau = niveauDefinitif(diagnostic, reevaluationsParEtudiant.get(p.id))
      if (niveau) niveauParEtudiant.set(p.id, niveau)
    }
    setNiveauxInscrits(niveauParEtudiant)
  }

  async function changerStatut(statut: StatutCohorte) {
    setEnCours(true)
    setErreur(null)
    const { error } = await supabase.from('cohorts').update({ statut }).eq('id', cohorte.id)
    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    onChange()
  }

  async function supprimer() {
    if (!window.confirm(`Supprimer la vague « ${nomVagueSeul(cohorte.nom)} » ? Les étudiants inscrits en seront retirés.`)) return
    setEnCours(true)
    const { error } = await supabase.from('cohorts').delete().eq('id', cohorte.id)
    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    onChange()
  }

  if (edition) {
    return (
      <CreerVague
        etablissementId={cohorte.etablissement_id}
        vague={cohorte}
        onAnnuler={() => setEdition(false)}
        onEnregistre={() => {
          setEdition(false)
          onChange()
        }}
      />
    )
  }

  return (
    <div className="card card-lift" style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flexGrow: 1, minWidth: 200 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="brand-font" style={{ fontSize: 14, color: 'var(--ink)' }}>
              {cohorte.nom}
            </span>
            <button
              onClick={voirTousLesEleves}
              style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-blue)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 999, padding: '4px 11px', cursor: 'pointer' }}
            >
              Voir tous les étudiants
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            {new Date(cohorte.date_debut).toLocaleDateString('fr-FR')} → {new Date(cohorte.date_fin).toLocaleDateString('fr-FR')}
            {cohorte.capacite_max ? ` · capacité ${cohorte.capacite_max}` : ''}
            {` · forfait ${formaterHeures(forfaitVague)}`}
          </div>
          <div style={{ fontSize: 11.5, color: professeurVague ? 'var(--accent-teal)' : 'var(--muted-2)' }}>
            {professeurVague ? `Professeur : ${professeurVague.prenom} ${professeurVague.nom}` : 'Aucun professeur désigné'}
          </div>
        </div>
        <select
          value={cohorte.statut}
          disabled={enCours}
          onChange={(e) => changerStatut(e.target.value as StatutCohorte)}
          style={{ fontSize: 12, border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', color: 'var(--ink)', background: 'var(--fond-champ, rgba(0,0,0,.22))' }}
        >
          {(Object.keys(LABELS_STATUT) as StatutCohorte[]).map((s) => (
            <option key={s} value={s}>
              {LABELS_STATUT[s]}
            </option>
          ))}
        </select>
        <button onClick={() => setEdition(true)} style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-blue)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 999, padding: '7px 13px', cursor: 'pointer' }}>
          Modifier
        </button>
        {/* Fond doré/orange plein, texte sombre — demande client du 2026-10-30, capture à
            l'appui : le reconnaître au premier coup d'œil parmi les boutons transparents
            voisins. Même dégradé que les boutons principaux de l'application
            (`boutonPrimaireStyle`), dont `--ink` (encre sombre en thème clair) garde le libellé
            lisible sur l'or. */}
        <button
          onClick={basculerDetail}
          className="btn-shine"
          style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', background: 'var(--accent-gradient)', border: 'none', borderRadius: 999, padding: '7px 13px', cursor: 'pointer' }}
        >
          {ouverte ? 'Masquer les inscrits' : 'Voir les inscrits'}
        </button>
        <button onClick={supprimer} disabled={enCours} style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 999, padding: '7px 13px', cursor: 'pointer' }}>
          Supprimer
        </button>
      </div>
      {erreur && <p style={{ color: 'var(--danger)', fontSize: 11.5 }}>{erreur}</p>}

      {listeInscritsOuverte && (
        <Modale titre={`Tous les étudiants · ${nomVagueSeul(cohorte.nom)}`} onFermer={() => setListeInscritsOuverte(false)} largeurMax={560}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {inscrits === null ? (
              <EtatChargement lignes={2} hauteur={38} />
            ) : inscrits.length === 0 ? (
              <EtatVide
                compact
                icone="etudiants"
                titre="Aucun étudiant inscrit"
                description="Les inscriptions se font depuis le dossier de l’étudiant, page Étudiants, en choisissant le programme collectif."
              />
            ) : (
              inscrits.map((etudiant) => (
                <div key={etudiant.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 26, height: 26, borderRadius: 999, background: 'var(--voile, rgba(255,255,255,.06))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-blue)', fontSize: 10, fontWeight: 800, flexShrink: 0 }}>
                    <PhotoOuInitiales personne={etudiant} />
                  </span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink)', flexGrow: 1, minWidth: 0 }}>
                    {etudiant.prenom} {etudiant.nom}
                  </span>
                  {niveauxInscrits.get(etudiant.id) && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--accent-blue)',
                        background: 'rgba(169,140,255,.14)',
                        border: '1px solid rgba(169,140,255,.3)',
                        borderRadius: 999,
                        padding: '2px 9px',
                        flexShrink: 0,
                      }}
                    >
                      {niveauxInscrits.get(etudiant.id)}
                    </span>
                  )}
                  <button
                    onClick={() => navigate(`/admin/etudiants/${etudiant.id}`)}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: 'var(--accent-blue)',
                      background: 'transparent',
                      border: '1px solid var(--border)',
                      borderRadius: 999,
                      padding: '4px 10px',
                      cursor: 'pointer',
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Voir fiche étudiant
                  </button>
                </div>
              ))
            )}
          </div>
        </Modale>
      )}

      {ouverte && (
        <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <ClassesVague cohorte={cohorte} classes={classes} loading={chargementClasses} recharger={rechargerClasses} heuresForfait={forfaitVague} />

          {/* Planning prévisionnel de la vague ENTIÈRE (demande client du 2026-09-23, point 8) :
              chemin legacy, seulement tant qu'aucune classe de niveau n'a été créée (0074) — dès
              la première classe, chacune a son propre professeur et son propre planning
              (ci-dessus). */}
          {!chargementClasses && classes.length === 0 && inscrits !== null && inscrits.length > 0 && (
            cohorte.teacher_id ? (
              <PanneauPlanningClasse
                studentIds={inscrits.map((e) => e.id)}
                cohortId={cohorte.id}
                teacherId={cohorte.teacher_id}
                heuresForfait={forfaitVague}
                dateFinParDefaut={cohorte.date_fin}
                titre={`Planning prévisionnel · ${cohorte.nom}`}
                peutModifier
                onChange={onChange}
              />
            ) : (
              <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0, lineHeight: 1.5 }}>
                Désignez un professeur pour cette vague (bouton <strong>Modifier</strong>) afin de pouvoir établir son
                planning prévisionnel.
              </p>
            )
          )}

        </div>
      )}
    </div>
  )
}

/* Classes de niveau d'une promotion (0074) : Beginner/Intermediate/Advanced, chacune avec son
   professeur et son créneau propres. Sans classe, la promotion reste gérée comme avant (bloc
   ci-dessus dans LigneVague). */
function ClassesVague({
  cohorte,
  classes,
  loading,
  recharger,
  heuresForfait,
}: {
  cohorte: Cohort
  classes: CohortClassRow[]
  loading: boolean
  recharger: () => void
  heuresForfait: number
}) {
  const { professeurs } = useProfesseurs()
  const [effectifs, setEffectifs] = useState<Map<string, string[]>>(new Map())
  const [formulaireOuvert, setFormulaireOuvert] = useState(false)
  const [classeEnEdition, setClasseEnEdition] = useState<CohortClassRow | null>(null)
  const [classeDepliee, setClasseDepliee] = useState<string | null>(null)
  const [classesEleveDepliees, setClassesEleveDepliees] = useState<Set<string>>(new Set())
  const [profilsEleves, setProfilsEleves] = useState<Map<string, Profile>>(new Map())
  const [classesEnChargement, setClassesEnChargement] = useState<Set<string>>(new Set())
  /* Gestion des professeurs d'une classe — demande client du 2026-10-11 : « un bouton attribuer
     un professeur pour chaque ligne de classe », à côté de « Modifier » (qui reste le chemin
     pour TOUS les champs de la classe) plutôt qu'à sa place. Depuis le 2026-10-30, ce bouton
     ouvre une pop-up (ProfesseursClasseModale) au lieu de déplier un formulaire dans la ligne.
     L'IDENTIFIANT de la classe, jamais la ligne elle-même : la pop-up reste ouverte après une
     attribution, et doit alors afficher la classe RECHARGÉE, pas l'instantané capturé au clic. */
  const [classePourProfesseur, setClassePourProfesseur] = useState<string | null>(null)
  /* Déplacement d'élèves vers une autre classe — demande client du 2026-10-30, capture à l'appui.
     Même choix que ci-dessus : l'identifiant de la classe de départ, pas la ligne elle-même. */
  const [classePourDeplacement, setClassePourDeplacement] = useState<string | null>(null)
  // Co-professeurs actifs par classe (0142, « co-enseignant actif ») : titulaire géré ci-dessus,
  // co-professeur(s) additionnel(s) gérés par CoProfesseursClasse.
  const [coProfesseurs, setCoProfesseurs] = useState<Map<string, { id: string; teacher_id: string }[]>>(new Map())
  const [erreur, setErreur] = useState<string | null>(null)

  const chargerEffectifs = useCallback(async () => {
    if (classes.length === 0) {
      setEffectifs(new Map())
      return
    }
    const { data } = await supabase.from('cohort_enrollments').select('student_id, cohort_class_id').eq('cohort_id', cohorte.id)
    const map = new Map<string, string[]>()
    for (const row of data ?? []) {
      if (!row.cohort_class_id) continue
      const liste = map.get(row.cohort_class_id) ?? []
      liste.push(row.student_id)
      map.set(row.cohort_class_id, liste)
    }
    setEffectifs(map)
  }, [classes, cohorte.id])

  const chargerCoProfesseurs = useCallback(async () => {
    const classeIds = classes.map((c) => c.id)
    if (classeIds.length === 0) {
      setCoProfesseurs(new Map())
      return
    }
    const { data } = await supabase
      .from('cohort_class_teachers')
      .select('id, cohort_class_id, teacher_id')
      .in('cohort_class_id', classeIds)
      .is('removed_at', null)
    const map = new Map<string, { id: string; teacher_id: string }[]>()
    for (const row of data ?? []) {
      const liste = map.get(row.cohort_class_id) ?? []
      liste.push({ id: row.id, teacher_id: row.teacher_id })
      map.set(row.cohort_class_id, liste)
    }
    setCoProfesseurs(map)
  }, [classes])

  /* Classes sans aucun cours à venir — demande client du 2026-10-30, capture à l'appui : même
     anomalie que `TagAucunCoursPlanifie` côté élève (CarteListeEtudiant.tsx), à l'échelle de la
     classe entière cette fois. Une séance « planifiee » dont la date est déjà passée ne compte
     plus : elle attend une clôture, ce n'est pas la même alerte (voir le commentaire jumeau côté
     élève). */
  const [classesAvecSeanceAVenir, setClassesAvecSeanceAVenir] = useState<Set<string>>(new Set())

  const chargerSeancesAVenir = useCallback(async () => {
    const classeIds = classes.map((c) => c.id)
    if (classeIds.length === 0) {
      setClassesAvecSeanceAVenir(new Set())
      return
    }
    const { data } = await supabase
      .from('sessions')
      .select('cohort_class_id')
      .in('cohort_class_id', classeIds)
      .eq('statut', 'planifiee')
      .gte('debut', new Date().toISOString())
    setClassesAvecSeanceAVenir(new Set((data ?? []).map((s) => s.cohort_class_id).filter((id): id is string => !!id)))
  }, [classes])

  useEffect(() => {
    chargerEffectifs()
    chargerCoProfesseurs()
    chargerSeancesAVenir()
  }, [chargerEffectifs, chargerCoProfesseurs, chargerSeancesAVenir])

  async function basculerVoirEleves(classe: CohortClassRow) {
    const estOuverte = classesEleveDepliees.has(classe.id)
    setClassesEleveDepliees((prev) => {
      const next = new Set(prev)
      if (estOuverte) next.delete(classe.id)
      else next.add(classe.id)
      return next
    })
    if (estOuverte) return
    const ids = effectifs.get(classe.id) ?? []
    const idsManquants = ids.filter((id) => !profilsEleves.has(id))
    if (idsManquants.length === 0) return
    setClassesEnChargement((prev) => new Set(prev).add(classe.id))
    const { data } = await supabase.from('profiles').select('*').in('id', idsManquants)
    setClassesEnChargement((prev) => {
      const next = new Set(prev)
      next.delete(classe.id)
      return next
    })
    if (!data) return
    setProfilsEleves((prev) => {
      const next = new Map(prev)
      for (const p of data) next.set(p.id, p)
      return next
    })
  }

  async function supprimer(classe: CohortClassRow) {
    if (
      !window.confirm(
        `Supprimer la classe ${LABEL_NIVEAU_CLASSE[classe.niveau]}${classe.nom ? ` « ${classe.nom} »` : ''} ? Les étudiants inscrits resteront dans la promotion, sans classe.`,
      )
    ) {
      return
    }
    const { error } = await supabase.from('cohort_classes').delete().eq('id', classe.id)
    if (error) {
      setErreur(error.message)
      return
    }
    recharger()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'var(--muted)', flexGrow: 1 }}>
          Classes de niveau
        </span>
        <button onClick={() => setFormulaireOuvert((v) => !v)} style={boutonSecondaireStyle}>
          {formulaireOuvert ? 'Fermer' : '+ Nouvelle classe'}
        </button>
      </div>

      {erreur && <MessageErreur>{erreur}</MessageErreur>}

      {classes.length === 0 && !loading && (
        <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0, lineHeight: 1.5 }}>
          Aucune classe créée. Sans classe, cette promotion reste gérée comme avant : un seul professeur, un planning
          commun à tous les inscrits. Créez une classe par niveau (Beginner/Intermediate/Advanced) pour affecter un
          professeur et un créneau propres à chaque groupe.
        </p>
      )}

      {classes.map((classe) => {
        const ids = effectifs.get(classe.id) ?? []
        const effectif = ids.length
        const prof = professeurs.find((p) => p.id === classe.teacher_id) ?? null
        const couleur =
          effectif < CAPACITE_MIN_CLASSE ? 'var(--danger)' : effectif >= CAPACITE_MAX_CLASSE ? 'var(--accent-gold, #e9cf94)' : 'var(--accent-teal)'
        const couleurNiveau = COULEUR_NIVEAU_CLASSE[classe.niveau]
        const periode = periodeClasse(classe)
        const coProfsClasse = coProfesseurs.get(classe.id) ?? []
        const nomsCoProfesseurs = coProfsClasse
          .map((cp) => professeurs.find((p) => p.id === cp.teacher_id))
          .filter((p): p is Database['public']['Tables']['profiles']['Row'] => !!p)
          .map((p) => `${p.prenom} ${p.nom}`)
        const sansSeanceAVenir = !classesAvecSeanceAVenir.has(classe.id)

        if (classeEnEdition?.id === classe.id) {
          return (
            <FormulaireClasse
              key={classe.id}
              cohorte={cohorte}
              classe={classe}
              onAnnuler={() => setClasseEnEdition(null)}
              onEnregistre={() => {
                setClasseEnEdition(null)
                recharger()
              }}
            />
          )
        }

        return (
          <div key={classe.id} className="card card-lift" style={{ padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flexGrow: 1, minWidth: 170 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 800,
                      letterSpacing: 0.2,
                      color: couleurNiveau,
                      background: `color-mix(in srgb, ${couleurNiveau} 16%, transparent)`,
                      border: `1px solid color-mix(in srgb, ${couleurNiveau} 42%, transparent)`,
                      borderRadius: 999,
                      padding: '2px 10px',
                    }}
                  >
                    {LABEL_NIVEAU_CLASSE[classe.niveau]}
                  </span>
                  {periode && <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{periode}</span>}
                  {classe.nom && <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{classe.nom}</span>}
                </div>
                {/* L'étiquette Matin/Midi/Soir a été retirée le 2026-10-30 (demande client) :
                    l'heure figure déjà dans l'intitulé de la classe (ex. « Beginner 19h30 »),
                    la répéter sous une autre forme n'ajoutait rien. Principal et secondaire(s)
                    restent sur deux lignes distinctes, l'un ne disant pas lequel des deux rôles
                    portait le nom affiché. */}
                <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                  Professeur principal :{' '}
                  <span style={{ color: prof ? 'var(--ink-2)' : 'var(--muted-2)', fontWeight: prof ? 700 : 400 }}>
                    {prof ? `${prof.prenom} ${prof.nom}` : 'non désigné'}
                  </span>
                </div>
                {nomsCoProfesseurs.length > 0 && (
                  <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                    Professeur{nomsCoProfesseurs.length > 1 ? 's' : ''} secondaire{nomsCoProfesseurs.length > 1 ? 's' : ''} :{' '}
                    <span style={{ color: 'var(--ink-2)', fontWeight: 700 }}>{nomsCoProfesseurs.join(', ')}</span>
                  </div>
                )}
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: couleur }}>
                {effectif} / {CAPACITE_MAX_CLASSE} étudiant{effectif > 1 ? 's' : ''}
                {effectif < CAPACITE_MIN_CLASSE ? ' · pas assez pour démarrer' : effectif >= CAPACITE_MAX_CLASSE ? ' · complet' : ''}
              </span>
              {sansSeanceAVenir && (
                <TagAucunCoursPlanifie
                  texte={false}
                  titre="Aucune séance à venir pour cette classe. Les séances déjà passées, clôturées ou non, ne comptent pas ici."
                />
              )}
              <button onClick={() => basculerVoirEleves(classe)} style={boutonSecondaireStyle}>
                {classesEleveDepliees.has(classe.id) ? 'Masquer les étudiants' : 'Voir les étudiants'}
              </button>
              {/* Sans élève, rien à déplacer : le bouton n'ouvrirait qu'une liste vide. */}
              {effectif > 0 && (
                <button onClick={() => setClassePourDeplacement(classe.id)} style={boutonSecondaireStyle}>
                  Déplacer un étudiant
                </button>
              )}
              <button
                onClick={() => setClassePourProfesseur(classe.id)}
                className={prof ? undefined : 'btn-shine'}
                style={prof ? boutonSecondaireStyle : { ...boutonPrimaireStyle, fontSize: 12.5, padding: '7px 13px' }}
              >
                {prof || coProfsClasse.length > 0 ? 'Voir les professeurs' : 'Attribuer un professeur'}
              </button>
              <button onClick={() => setClasseEnEdition(classe)} style={boutonSecondaireStyle}>
                Modifier
              </button>
              <button onClick={() => setClasseDepliee(classe.id)} style={boutonSecondaireStyle}>
                Planning de la classe
              </button>
              <button onClick={() => supprimer(classe)} style={boutonDangerStyle}>
                Supprimer
              </button>
            </div>

            {classePourProfesseur === classe.id && (
              <ProfesseursClasseModale
                classe={classe}
                professeurs={professeurs}
                coProfesseurs={coProfsClasse}
                onFermer={() => setClassePourProfesseur(null)}
                onChange={() => {
                  recharger()
                  chargerCoProfesseurs()
                }}
              />
            )}

            {/* Plus de `classesCibles` ni d'`effectifs` passés depuis cet écran : la fenêtre
                charge elle-même TOUTES les classes de l'établissement, puisqu'elle doit
                désormais proposer celles des autres vagues (2026-11-19). */}
            {classePourDeplacement === classe.id && (
              <DeplacerEtudiantsModale
                classe={classe}
                studentIds={ids}
                onFermer={() => setClassePourDeplacement(null)}
                onChange={() => {
                  recharger()
                  chargerEffectifs()
                  chargerSeancesAVenir()
                }}
              />
            )}

            {classeDepliee === classe.id && (
              <Modale
                titre={`Planning · ${LABEL_NIVEAU_CLASSE[classe.niveau]}${classe.nom ? ` — ${classe.nom}` : ''}`}
                onFermer={() => setClasseDepliee(null)}
                largeurMax={620}
              >
                {classe.teacher_id ? (
                  <PanneauPlanningClasse
                    studentIds={ids}
                    cohortClassId={classe.id}
                    teacherId={classe.teacher_id}
                    dateFinParDefaut={cohorte.date_fin}
                    heuresForfait={heuresForfait}
                    titre={`Planifier de nouveaux créneaux · ${LABEL_NIVEAU_CLASSE[classe.niveau]}${classe.nom ? ` — ${classe.nom}` : ''}`}
                    peutModifier
                  />
                ) : (
                  <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0 }}>
                    Désignez un professeur pour cette classe (bouton <strong>Attribuer un professeur</strong>) afin de
                    pouvoir établir son planning.
                  </p>
                )}
              </Modale>
            )}

            {classesEleveDepliees.has(classe.id) && (
              <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {ids.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0 }}>Aucun étudiant dans cette classe.</p>
                ) : classesEnChargement.has(classe.id) ? (
                  <EtatChargement lignes={2} hauteur={28} />
                ) : (
                  ids.map((id) => {
                    const etudiant = profilsEleves.get(id)
                    if (!etudiant) return null
                    return (
                      <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ width: 24, height: 24, borderRadius: 999, background: 'var(--voile, rgba(255,255,255,.06))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-blue)', fontSize: 10, fontWeight: 800, flexShrink: 0 }}>
                          <PhotoOuInitiales personne={etudiant} />
                        </span>
                        <span style={{ fontSize: 12.5, color: 'var(--ink)' }}>
                          {etudiant.prenom} {etudiant.nom}
                        </span>
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </div>
        )
      })}

      {formulaireOuvert && (
        <FormulaireClasse
          cohorte={cohorte}
          onAnnuler={() => setFormulaireOuvert(false)}
          onEnregistre={() => {
            setFormulaireOuvert(false)
            recharger()
          }}
        />
      )}
    </div>
  )
}

/* Faire passer un ou plusieurs élèves dans une autre classe — demande client du 2026-10-30,
   capture à l'appui : « pour chaque classe, rajoute un bouton "Déplacer un étudiant". Un pop-up
   apparaîtra [...] dans lequel on aura la liste des étudiants de la classe. Pour les étudiants
   sélectionnés, une fonctionnalité déplacer apparaîtra [...] Indique dans le pop-up que cette
   fonctionnalité permet de faire passer un ou plusieurs étudiants à une classe supérieure. »

   C'est aussi le seul chemin pour changer la classe d'un élève depuis le 2026-10-19, date à
   laquelle le client a tranché que vague et classe ne se modifient plus élève par élève depuis sa
   fiche, mais toujours depuis Cours collectifs (voir le texte affiché sur la fiche étudiant).

   Tout le travail est fait par api/admin/deplacer-etudiants-classe.ts, pas ici : un déplacement
   n'est pas une écriture mais cinq, dont trois hors de portée du navigateur (ouvrir un forfait,
   désinscrire des séances déjà planifiées, mettre à jour les invitations Google). Cet écran se
   contente de choisir qui part et où, et de dire ce qui va se passer AVANT de le faire. */
/* Exportée pour ses tests (__tests__/deplacerEtudiantsCompteur.test.tsx) : le choix du sort des
   heures restantes touche à de l'argent déjà encaissé, et se vérifie donc au niveau du
   formulaire, pas à travers tout l'écran Cours collectifs. */
export function DeplacerEtudiantsModale({
  classe,
  studentIds,
  onFermer,
  onChange,
}: {
  classe: CohortClassRow
  studentIds: string[]
  onFermer: () => void
  onChange: () => void
}) {
  const { session } = useProfileContext()
  const [eleves, setEleves] = useState<Profile[] | null>(null)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [classeCibleId, setClasseCibleId] = useState('')
  /* La vague d'arrivée, celle de la classe de départ par défaut : le cas de loin le plus
     fréquent reste le passage à la classe suivante de la même promotion. */
  const [vagueCibleId, setVagueCibleId] = useState(classe.cohort_id)
  /* Sort des heures restantes d'un élève à mi-parcours — décision client du 2026-11-19 :
     « il faut alors l'avertir et lui donner le choix [...] il faut que l'admin valide son
     choix ». Volontairement sans valeur par défaut : tant que rien n'est coché, le bouton reste
     fermé. Pré-cocher l'une des deux options reviendrait à décider à sa place du sort d'heures
     déjà payées. */
  const [choixCompteur, setChoixCompteur] = useState<'conserver' | 'reinitialiser' | null>(null)
  /* Heures suivies et forfait de chaque élève de la classe : de quoi savoir lesquels sont à
     mi-parcours, et ANNONCER les volumes en jeu — « 12 h suivies sur 20 h » dit ce qui se joue
     là où « des heures restantes » ne dit rien. */
  const [parcours, setParcours] = useState<Map<string, { consommees: number; forfait: number }>>(new Map())
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)

  useEffect(() => {
    let annule = false
    async function charger() {
      if (studentIds.length === 0) {
        setEleves([])
        return
      }
      const { data } = await supabase.from('profiles').select('*').in('id', studentIds)
      if (annule) return
      setEleves(
        (data ?? []).sort((a, b) => `${a.nom ?? ''} ${a.prenom ?? ''}`.localeCompare(`${b.nom ?? ''} ${b.prenom ?? ''}`, 'fr')),
      )
    }
    charger()
    return () => {
      annule = true
    }
  }, [studentIds])

  /* Les heures réellement suivies DANS CETTE CLASSE (0146) et le forfait de chaque élève : la
     même jointure manuelle sessions → hour_ledger qu'api/_lib/finDeForfait.ts et que la fiche
     candidat collectif — c'est la même question posée au même endroit, elle doit donner la même
     réponse partout. */
  useEffect(() => {
    let annule = false
    async function charger() {
      if (studentIds.length === 0) return
      const [{ data: seances }, { data: vague }, { data: forfaitsEleves }] = await Promise.all([
        supabase.from('sessions').select('id').eq('cohort_class_id', classe.id),
        supabase.from('cohorts').select('heures_forfait').eq('id', classe.cohort_id).maybeSingle(),
        /* TOUS les forfaits collectifs de ces élèves, et non les seuls encore ouverts : les
           ouverts donnent le volume à atteindre, et les soldés comme les ouverts servent à
           rattacher les reprises d'antériorité (0140) à leur classe. */
        supabase
          .from('packages')
          .select('id, student_id, total_heures, cohort_class_id, clos_le')
          .eq('type_programme', 'collectif')
          .in('student_id', studentIds),
      ])
      const idsSeances = (seances ?? []).map((s) => s.id)
      /* Toutes les écritures de ces élèves, triées en mémoire par la règle partagée : filtrer
         sur `session_id` en base perdrait justement les reprises, qui n'en ont pas. */
      const { data: debits } = await supabase
        .from('hour_ledger')
        .select('student_id, heures, session_id, package_id')
        .eq('type_ecriture', 'debit_etudiant')
        .in('student_id', studentIds)
      if (annule) return

      const classeParSeance = new Map<string, string | null>(idsSeances.map((id) => [id, classe.id]))
      const classeParForfait = new Map<string, string | null>(
        (forfaitsEleves ?? []).map((f) => [f.id, f.cohort_class_id]),
      )
      const forfaitVague = vague?.heures_forfait ?? 0
      /* Le forfait PROPRE à chaque élève, pas celui que vend la vague. Un élève déjà déplacé une
         fois en conservant son compteur porte un forfait réduit — 20 h dans une vague qui en
         vend 32 — et c'est ce total-là que la route reprendra. */
      const forfaitDe = new Map<string, number>()
      for (const f of forfaitsEleves ?? []) {
        if (!f.student_id || f.clos_le != null) continue
        const total = Number(f.total_heures)
        if (Number.isFinite(total) && total > 0) forfaitDe.set(f.student_id, total)
      }

      const parEleve = new Map<string, { consommees: number; forfait: number }>()
      for (const id of studentIds) {
        const siennes = (debits ?? []).filter((d) => d.student_id === id)
        parEleve.set(id, {
          consommees: heuresDeLaClasse(siennes, classeParSeance, classeParForfait, classe.id),
          forfait: forfaitDe.get(id) ?? forfaitVague,
        })
      }
      setParcours(parEleve)
    }
    charger()
    return () => {
      annule = true
    }
  }, [studentIds, classe.id, classe.cohort_id])

  const { creneaux: creneauxClasses } = useCreneauxClasses()
  /* TOUTES les classes de l'établissement, et non les seules sœurs de la vague en cours —
     demande client du 2026-11-19 : « l'admin doit pouvoir choisir la vague et la classe dans
     laquelle l'étudiant sera déplacé ». Le hook rend aussi les inscrits de chaque classe, ce qui
     donne la place restante sans requête de plus. */
  const { classes: toutesClasses } = useClassesAvecMembres()
  const vagues = useMemo(
    () => trierVaguesChronologiquement([...new Map(toutesClasses.map((c) => [c.classe.cohort_id, c.cohorte])).values()].filter((v): v is Cohort => !!v)),
    [toutesClasses],
  )
  const classesDeLaVague = useMemo(
    () => toutesClasses.filter((c) => c.classe.cohort_id === vagueCibleId && c.classe.id !== classe.id),
    [toutesClasses, vagueCibleId, classe.id],
  )
  const placesDe = (classeId: string) =>
    CAPACITE_MAX_CLASSE - (toutesClasses.find((c) => c.classe.id === classeId)?.membreIds.length ?? 0)

  const cible = classesDeLaVague.find((c) => c.classe.id === classeCibleId)?.classe ?? null
  const changeDeVague = vagueCibleId !== classe.cohort_id

  /* À mi-parcours = des heures suivies, mais pas toutes. Ni l'élève vierge de toute heure (rien
     à arbitrer), ni celui qui a fini son forfait (rien à reporter). Même définition que la base
     (0074 / 0147 / 0164) et que la route. */
  const miParcours = useMemo(
    () =>
      (eleves ?? []).filter((e) => {
        const p = parcours.get(e.id)
        return !!p && p.forfait > 0 && p.consommees > 0 && p.consommees < p.forfait && selection.has(e.id)
      }),
    [eleves, parcours, selection],
  )
  const choixRequis = miParcours.length > 0
  const choixManquant = choixRequis && choixCompteur === null
  /* Places restantes dans la classe visée, affichées avant le clic : la base refuse un 8e élève
     (trigger 0074) et la route refuse le lot entier plutôt que d'en déplacer la moitié — autant
     que l'admin le voie pendant qu'il coche, pas après. */
  const placesCible = cible ? placesDe(cible.id) : null
  const tropDEleves = placesCible !== null && selection.size > placesCible

  function basculer(id: string) {
    setSelection((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function deplacer() {
    if (!session || !classeCibleId || selection.size === 0) return
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/admin/deplacer-etudiants-classe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
      body: JSON.stringify({
        classeSourceId: classe.id,
        classeCibleId,
        studentIds: [...selection],
        ...(choixCompteur ? { compteurHeures: choixCompteur } : {}),
      }),
    })
    const resultat = (await reponse.json().catch(() => ({}))) as { error?: string }
    setEnCours(false)
    if (!reponse.ok) {
      setErreur(resultat.error ?? 'Le déplacement a échoué.')
      return
    }
    onChange()
    onFermer()
  }

  return (
    <Modale
      titre={`Déplacer un étudiant · ${LABEL_NIVEAU_CLASSE[classe.niveau]}${classe.nom ? ` — ${classe.nom}` : ''}`}
      onFermer={onFermer}
      largeurMax={560}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Reformulé le 2026-11-19 : « on doit pouvoir déplacer un étudiant en classe supérieure
            mais on doit pouvoir le déplacer dans une autre classe de même niveau également. »
            Le mécanisme acceptait déjà n'importe quelle classe — c'est cette phrase, et elle
            seule, qui laissait croire le contraire. */}
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
          Cette fonctionnalité déplace un ou plusieurs étudiants vers une autre classe : niveau supérieur, même
          niveau, ou classe d'une autre vague. Cochez les étudiants concernés, choisissez la vague et la classe
          d'arrivée, et toutes leurs informations suivront : niveau, professeurs, période de cours et planning.
        </p>
        <p style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.6 }}>
          Les heures déjà faites restent inscrites à leur dossier, au titre de la classe précédente. Un nouveau
          forfait s’ouvre sur la classe d’arrivée ; pour un étudiant qui n’a pas terminé le sien, vous choisirez
          plus bas si ce forfait reprend ses heures restantes ou repart complet.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={etiquetteStyle}>Étudiants de la classe</span>
          {eleves === null ? (
            <EtatChargement lignes={3} hauteur={30} />
          ) : eleves.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0 }}>Aucun étudiant dans cette classe.</p>
          ) : (
            <div
              style={{
                borderRadius: 14,
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                maxHeight: 260,
                overflowY: 'auto',
              }}
            >
              {eleves.map((etudiant) => (
                <label
                  key={etudiant.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 13px',
                    borderBottom: '1px solid var(--border-soft)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selection.has(etudiant.id)}
                    onChange={() => basculer(etudiant.id)}
                    style={{ width: 15, height: 15, accentColor: 'var(--accent-blue)', flexShrink: 0 }}
                  />
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      background: 'var(--voile, rgba(255,255,255,.06))',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--accent-blue)',
                      fontSize: 10,
                      fontWeight: 800,
                      flexShrink: 0,
                    }}
                  >
                    <PhotoOuInitiales personne={etudiant} />
                  </span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink)' }}>
                    {etudiant.prenom} {etudiant.nom}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* La section de déplacement n'apparaît qu'une fois au moins un étudiant sélectionné —
            c'est la demande, mot pour mot : « pour les étudiants sélectionnés, une fonctionnalité
            déplacer apparaîtra dans le pop-up ». */}
        {selection.size > 0 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              borderTop: '1px solid var(--border-soft)',
              paddingTop: 14,
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--accent-gold, #e9cf94)' }}>
              {selection.size} étudiant{selection.size > 1 ? 's' : ''} sélectionné{selection.size > 1 ? 's' : ''}
            </span>
            <>
                {/* `Champ` et non un `<span>` d'etiquette comme avant : il enveloppe le
                    controle dans un vrai `<label>`. Le declencheur de ListeChoix est un
                    `<button>` — sans cette association, il s'annonce sans nom aux lecteurs
                    d'ecran, et aucun test ne peut le viser par son intitule. */}
                <Champ label="Nouvelle vague">
                  <ListeChoix
                    options={vagues.map((v) => ({
                      id: v.id,
                      libelle: `${nomVagueSeul(v.nom)}${v.id === classe.cohort_id ? ' · vague actuelle' : ''}`,
                    }))}
                    valeur={vagueCibleId}
                    onChange={(id) => {
                      setVagueCibleId(id)
                      // La classe choisie appartenait à l'autre vague : la garder sélectionnée
                      // afficherait un nom qui ne figure plus dans la liste d'en dessous.
                      setClasseCibleId('')
                    }}
                    placeholder="Choisir une vague…"
                  />
                </Champ>

                {/* Ce paragraphe disait jusqu'au 2026-11-19 que changer de vague à mi-parcours
                    était refusé. Ce n'est plus vrai : le client a tranché que l'admin décide à
                    la place du refus, et le bloc de choix juste en dessous porte désormais cette
                    décision. Il ne reste ici que ce qui change vraiment de nature quand on
                    quitte la promotion — la période de cours et le planning. */}
                {changeDeVague && (
                  <p style={{ fontSize: 11.5, color: 'var(--muted)', margin: 0, lineHeight: 1.5 }}>
                    Changer de vague rattache aussi l’étudiant à la période de cours et au planning de la vague
                    d’arrivée.
                  </p>
                )}

                {classesDeLaVague.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--muted-2)', margin: 0, lineHeight: 1.5 }}>
                    Cette vague n’a pas d’autre classe. Créez la classe de destination (bouton{' '}
                    <strong>+ Nouvelle classe</strong>) avant de déplacer des étudiants.
                  </p>
                ) : (
                <Champ label="Nouvelle classe">
                  <ListeChoix
                    options={classesDeLaVague.map(({ classe: c }) => {
                      const places = placesDe(c.id)
                      return {
                        id: c.id,
                        libelle: `${LABEL_NIVEAU_CLASSE[c.niveau]}${c.nom ? ` — ${c.nom}` : ''} · ${libelleCreneau(creneauxClasses, c.creneau)} · ${places <= 0 ? 'complet' : `${places} place${places > 1 ? 's' : ''}`}`,
                      }
                    })}
                    valeur={classeCibleId}
                    onChange={setClasseCibleId}
                    placeholder="Choisir une classe…"
                  />
                </Champ>
                )}
                {/* L'avertissement et le choix — demande client du 2026-11-19 : « il faut alors
                    l'avertir et lui donner le choix [...] il faut mettre en valeur ce choix. Il
                    faut que l'admin valide son choix. » Avec les VOLUMES RÉELS de chaque élève :
                    « 10h suivies sur 32h, 22h restantes » dit ce qui est en jeu là où « des
                    heures restantes » ne dit rien.

                    La première version de ce cadre ne se voyait pas : mesuré en production, son
                    fond translucide donnait 1,05 de contraste avec la carte blanche — autant dire
                    rien, exactement le défaut relevé deux jours plus tôt sur les listes
                    déroulantes. Un aplat pâle ne suffit pas à « mettre en valeur » sur fond clair.
                    Ce qui le fait, et qui est repris des maquettes du client : le bandeau d'or de
                    l'attention (`--fond-bandeau-avertissement`), un REPÈRE vertical plein à gauche
                    (`--hoc-repere-or`, contraste ~2,6 sur blanc) et un titre en or sombre
                    (`--warning`, #8a5e12 dans l'espace clair) précédé de l'icône d'alerte. */}
                {choixRequis && (
                  <div
                    style={{
                      borderRadius: 14,
                      border: '1px solid var(--hoc-repere-or, rgba(233,207,148,.55))',
                      borderLeft: '5px solid var(--hoc-repere-or, #e9cf94)',
                      background: 'var(--fond-bandeau-avertissement, rgba(233,207,148,.14))',
                      padding: '13px 15px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 800,
                        color: 'var(--warning, #e9cf94)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      {/* Icône SVG en `currentColor`, jamais un glyphe emoji : « ⚠ » se rend en
                          orange quoi qu'on demande (Segoe UI Emoji). */}
                      <Icone nom="alerte" taille={16} />
                      {miParcours.length > 1
                        ? 'Ces étudiants n’ont pas terminé leur forfait'
                        : 'Cet étudiant n’a pas terminé son forfait'}
                    </span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {miParcours.map((e) => {
                        const p = parcours.get(e.id)
                        const restantes = p ? p.forfait - p.consommees : 0
                        return (
                          <span key={e.id} style={{ fontSize: 12.5, color: 'var(--ink, #ece7fa)', lineHeight: 1.6 }}>
                            {e.prenom} {e.nom} — {formaterHeures(p?.consommees ?? 0)} suivies sur{' '}
                            {formaterHeures(p?.forfait ?? 0)}, <strong>{formaterHeures(restantes)} restantes</strong>
                          </span>
                        )
                      })}
                    </div>
                    <span style={{ fontSize: 11.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
                      Choisissez ce que deviennent ces heures. Ce choix est définitif : il est appliqué au moment du
                      déplacement.
                    </span>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                      {(
                        [
                          {
                            valeur: 'conserver' as const,
                            titre: 'Conserver le compteur',
                            detail:
                              'Le nouveau forfait reprend les heures restantes. Rien n’est perdu, rien n’est refacturé.',
                          },
                          {
                            valeur: 'reinitialiser' as const,
                            titre: 'Réinitialiser le compteur',
                            detail:
                              'Le nouveau forfait repart complet, au tarif de la vague. Les heures restantes sont abandonnées.',
                          },
                        ]
                      ).map((option) => (
                        <label
                          key={option.valeur}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 9,
                            borderRadius: 10,
                            cursor: 'pointer',
                            /* Le choix coché doit se voir d'un coup d'œil, puisque c'est lui qui
                               sera appliqué : bordure violette de 2 px, et non 1 px comme au
                               repos — sans quoi seule la pastille du bouton radio distingue les
                               deux cartes. */
                            border:
                              choixCompteur === option.valeur
                                ? '2px solid var(--accent-blue)'
                                : '1px solid var(--border)',
                            padding: choixCompteur === option.valeur ? '9px 11px' : '10px 12px',
                            background:
                              choixCompteur === option.valeur
                                ? 'var(--fond-bandeau-info, rgba(169,140,255,.16))'
                                : 'var(--surface)',
                            boxShadow: 'var(--shadow-card, none)',
                          }}
                        >
                          <input
                            type="radio"
                            name="compteur-heures"
                            checked={choixCompteur === option.valeur}
                            onChange={() => setChoixCompteur(option.valeur)}
                            style={{ marginTop: 2, width: 15, height: 15, accentColor: 'var(--accent-blue)', flexShrink: 0 }}
                          />
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink)' }}>{option.titre}</span>
                            <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5 }}>{option.detail}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {tropDEleves && (
                  <MessageErreur>
                    {placesCible === 0
                      ? 'Cette classe est complète (7 étudiants maximum).'
                      : `Cette classe ne peut accueillir que ${placesCible} étudiant${placesCible && placesCible > 1 ? 's' : ''} de plus.`}
                  </MessageErreur>
                )}
            </>
            {erreur && <MessageErreur>{erreur}</MessageErreur>}
            <button
              onClick={deplacer}
              disabled={enCours || !classeCibleId || tropDEleves || choixManquant}
              className="btn-shine"
              style={{
                ...boutonPrimaireStyle,
                alignSelf: 'flex-start',
                opacity: enCours || !classeCibleId || tropDEleves || choixManquant ? 0.6 : 1,
              }}
            >
              {enCours
                ? 'Déplacement…'
                : `Déplacer ${selection.size} étudiant${selection.size > 1 ? 's' : ''}${cible ? ` vers ${LABEL_NIVEAU_CLASSE[cible.niveau]}${cible.nom ? ` — ${cible.nom}` : ''}` : ''}`}
            </button>
          </div>
        )}
      </div>
    </Modale>
  )
}

/* Toute la gestion des professeurs d'une classe de niveau, dans UNE SEULE pop-up — demande
   client du 2026-10-30 : « quand l'utilisateur clique sur le bouton [...] un pop-up devrait
   apparaître au lieu d'un pliage/dépliage d'informations. Dans le pop-up, on doit pouvoir
   ajouter, changer ou supprimer un professeur principal ou secondaire ». Elle remplace les deux
   blocs qui se dépliaient l'un sous l'autre dans la ligne de classe (attribution du titulaire
   d'un côté, co-professeurs de l'autre) : la ligne devenait illisible dès qu'un second
   professeur était attribué, et rien n'y disait lequel des deux rôles portait quel nom.

   Deux mécanismes distincts derrière les deux sections, inchangés depuis 0142 :
     * PRINCIPAL = `cohort_classes.teacher_id` (0074). Un seul, posé, remplacé ou retiré par un
       simple UPDATE — les séances déjà planifiées gardent leur propre `teacher_id` et ne sont
       donc jamais touchées, exactement comme avant cette pop-up.
     * SECONDAIRE(S) = `cohort_class_teachers` (0142), autant qu'on veut. L'ajout passe par la
       fonction SQL `ajouter_professeur_classe` (rien à transférer) ; le retrait par
       api/admin/retirer-professeur-classe.ts, qui ANNULE en plus les séances à venir de ce
       professeur pour cette classe — retirer une réunion Google et prévenir les personnes
       concernées est hors de portée de Postgres.
   D'où une asymétrie assumée, et dite à l'écran : retirer un secondaire annule ses séances à
   venir, retirer le principal n'annule rien. */
function ProfesseursClasseModale({
  classe,
  professeurs,
  coProfesseurs,
  onFermer,
  onChange,
}: {
  classe: CohortClassRow
  professeurs: Database['public']['Tables']['profiles']['Row'][]
  coProfesseurs: { id: string; teacher_id: string }[]
  onFermer: () => void
  onChange: () => void
}) {
  const { session } = useProfileContext()
  /* Ouverte d'emblée sur le choix du principal quand la classe n'en a aucun : c'est la seule
     raison d'ouvrir cette pop-up dans ce cas-là — le bouton s'appelle alors « Attribuer un
     professeur », pas « Voir les professeurs ». */
  const [formulaire, setFormulaire] = useState<'principal' | 'secondaire' | null>(classe.teacher_id ? null : 'principal')
  const [teacherId, setTeacherId] = useState('')
  const [motif, setMotif] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [secondaireARetirer, setSecondaireARetirer] = useState<{ id: string; teacher_id: string } | null>(null)
  const [retraitPrincipal, setRetraitPrincipal] = useState(false)

  const principal = professeurs.find((p) => p.id === classe.teacher_id) ?? null
  /* Ni le titulaire ni un co-professeur déjà actif : la base refuserait le doublon (index unique
     de 0142) et l'admin ne l'aurait découvert qu'après avoir cliqué. */
  const idsExclus = new Set<string | null>([classe.teacher_id, ...coProfesseurs.map((c) => c.teacher_id)])
  const proposables = professeurs.filter((p) => !idsExclus.has(p.id))

  function nommer(id: string) {
    const prof = professeurs.find((p) => p.id === id)
    return prof ? `${prof.prenom} ${prof.nom}` : 'Professeur inconnu'
  }

  function reinitialiser() {
    setFormulaire(null)
    setTeacherId('')
    setMotif('')
    setErreur(null)
    setSecondaireARetirer(null)
    setRetraitPrincipal(false)
  }

  async function enregistrerPrincipal() {
    if (!teacherId) return
    setEnCours(true)
    setErreur(null)
    const { error } = await supabase.from('cohort_classes').update({ teacher_id: teacherId }).eq('id', classe.id)
    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    reinitialiser()
    onChange()
  }

  async function retirerPrincipal() {
    setEnCours(true)
    setErreur(null)
    const { error } = await supabase.from('cohort_classes').update({ teacher_id: null }).eq('id', classe.id)
    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    reinitialiser()
    onChange()
  }

  async function ajouterSecondaire() {
    if (!teacherId) return
    setEnCours(true)
    setErreur(null)
    const { error } = await supabase.rpc('ajouter_professeur_classe', {
      p_cohort_class_id: classe.id,
      p_teacher_id: teacherId,
      p_motif: motif || null,
    })
    setEnCours(false)
    if (error) {
      setErreur(error.message)
      return
    }
    reinitialiser()
    onChange()
  }

  async function retirerSecondaire() {
    if (!secondaireARetirer || !session) return
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/admin/retirer-professeur-classe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
      body: JSON.stringify({ assignationId: secondaireARetirer.id, motif: motif || null }),
    })
    const resultat = (await reponse.json().catch(() => ({}))) as { error?: string }
    setEnCours(false)
    if (!reponse.ok) {
      setErreur(resultat.error ?? 'Le retrait du professeur a échoué.')
      return
    }
    reinitialiser()
    onChange()
  }

  return (
    <Modale
      titre={`Professeurs · ${LABEL_NIVEAU_CLASSE[classe.niveau]}${classe.nom ? ` — ${classe.nom}` : ''}`}
      onFermer={onFermer}
      largeurMax={540}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {erreur && <MessageErreur>{erreur}</MessageErreur>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ ...etiquetteStyle, fontSize: 11 }}>Professeur principal</span>

          {retraitPrincipal ? (
            <div className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 12.5, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                Retirer <strong>{principal ? `${principal.prenom} ${principal.nom}` : 'ce professeur'}</strong> de cette
                classe ? Les séances déjà planifiées lui restent attribuées et ne sont pas annulées. Tant qu'aucun
                professeur principal n'est désigné, la classe ne peut plus être planifiée depuis l'administration.
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => setRetraitPrincipal(false)} disabled={enCours} style={{ ...boutonSecondaireStyle, flexGrow: 1 }}>
                  Annuler
                </button>
                <button
                  onClick={retirerPrincipal}
                  disabled={enCours}
                  style={{ ...boutonDangerStyle, flexGrow: 1, opacity: enCours ? 0.6 : 1 }}
                >
                  {enCours ? 'Retrait…' : 'Retirer'}
                </button>
              </div>
            </div>
          ) : formulaire === 'principal' ? (
            <div className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} style={champStyle}>
                <option value="">Choisir un professeur</option>
                {proposables.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.prenom} {p.nom}
                  </option>
                ))}
              </select>
              {proposables.length === 0 && (
                <p style={{ fontSize: 11.5, color: 'var(--muted-2)', margin: 0 }}>
                  Tous les professeurs sont déjà attribués à cette classe.
                </p>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={reinitialiser} disabled={enCours} style={boutonSecondaireStyle}>
                  Annuler
                </button>
                <button
                  onClick={enregistrerPrincipal}
                  disabled={!teacherId || enCours}
                  className="btn-shine"
                  style={{ ...boutonPrimaireStyle, flexGrow: 1, opacity: !teacherId || enCours ? 0.6 : 1 }}
                >
                  {enCours ? 'Enregistrement…' : 'Confirmer'}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: principal ? 'var(--ink)' : 'var(--muted-2)', flexGrow: 1, minWidth: 140 }}>
                {principal ? `${principal.prenom} ${principal.nom}` : 'Aucun professeur principal désigné'}
              </span>
              <button
                onClick={() => {
                  setErreur(null)
                  setTeacherId('')
                  setFormulaire('principal')
                }}
                style={boutonSecondaireStyle}
              >
                {principal ? 'Changer' : 'Attribuer'}
              </button>
              {principal && (
                <button
                  onClick={() => {
                    setErreur(null)
                    setRetraitPrincipal(true)
                  }}
                  style={boutonDangerStyle}
                >
                  Retirer
                </button>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-soft)', paddingTop: 16 }}>
          <span style={{ ...etiquetteStyle, fontSize: 11 }}>Professeur(s) secondaire(s)</span>
          <p style={{ fontSize: 11.5, color: 'var(--muted-2)', margin: 0, lineHeight: 1.5 }}>
            Co-enseignant : il voit la classe dans son espace et peut y planifier ses propres séances, au même titre
            que le professeur principal.
          </p>

          {secondaireARetirer ? (
            <div className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 12.5, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                Retirer <strong>{nommer(secondaireARetirer.teacher_id)}</strong> ? Ses séances encore à venir pour cette
                classe seront <strong>annulées</strong> et sont à replanifier. Les étudiants et ce professeur en seront
                prévenus, et les réunions correspondantes retirées de leurs agendas. Les séances déjà données ne sont
                pas touchées.
              </p>
              <input
                placeholder="Motif du retrait (optionnel)"
                value={motif}
                onChange={(e) => setMotif(e.target.value)}
                style={champStyle}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => setSecondaireARetirer(null)} disabled={enCours} style={{ ...boutonSecondaireStyle, flexGrow: 1 }}>
                  Annuler
                </button>
                <button
                  onClick={retirerSecondaire}
                  disabled={enCours}
                  style={{ ...boutonDangerStyle, flexGrow: 1, opacity: enCours ? 0.6 : 1 }}
                >
                  {enCours ? 'Retrait…' : 'Retirer et annuler ses séances'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {coProfesseurs.length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--muted-2)', margin: 0 }}>Aucun professeur secondaire.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {coProfesseurs.map((cp) => (
                    <div key={cp.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 13, color: 'var(--ink)', flexGrow: 1, minWidth: 140 }}>
                        {nommer(cp.teacher_id)}
                      </span>
                      <button
                        onClick={() => {
                          setErreur(null)
                          setMotif('')
                          setSecondaireARetirer(cp)
                        }}
                        style={boutonDangerStyle}
                      >
                        Retirer
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {formulaire === 'secondaire' ? (
                <div className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} style={champStyle}>
                    <option value="">Choisir un professeur</option>
                    {proposables.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.prenom} {p.nom}
                      </option>
                    ))}
                  </select>
                  {proposables.length === 0 && (
                    <p style={{ fontSize: 11.5, color: 'var(--muted-2)', margin: 0 }}>
                      Tous les professeurs sont déjà attribués à cette classe.
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={reinitialiser} disabled={enCours} style={boutonSecondaireStyle}>
                      Annuler
                    </button>
                    <button
                      onClick={ajouterSecondaire}
                      disabled={!teacherId || enCours}
                      className="btn-shine"
                      style={{ ...boutonPrimaireStyle, flexGrow: 1, opacity: !teacherId || enCours ? 0.6 : 1 }}
                    >
                      {enCours ? 'Enregistrement…' : 'Confirmer'}
                    </button>
                  </div>
                </div>
              ) : classe.teacher_id ? (
                <button
                  onClick={() => {
                    setErreur(null)
                    setTeacherId('')
                    setFormulaire('secondaire')
                  }}
                  style={{ ...boutonSecondaireStyle, alignSelf: 'flex-start' }}
                >
                  + Ajouter un professeur secondaire
                </button>
              ) : (
                /* Même garde qu'avant la pop-up : sans titulaire, « Attribuer » ci-dessus fait
                   déjà exactement cela — un secondaire sans principal n'aurait aucun sens. */
                <p style={{ fontSize: 11.5, color: 'var(--muted-2)', margin: 0 }}>
                  Désignez d'abord un professeur principal pour pouvoir lui adjoindre un secondaire.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Modale>
  )
}

function FormulaireClasse({
  cohorte,
  classe,
  onAnnuler,
  onEnregistre,
}: {
  cohorte: Cohort
  classe?: CohortClassRow
  onAnnuler: () => void
  onEnregistre: () => void
}) {
  const { profile, session } = useProfileContext()
  const { professeurs } = useProfesseurs()
  const { creneaux: creneauxClasses } = useCreneauxClasses()
  const [niveau, setNiveau] = useState<NiveauClasse>(classe?.niveau ?? 'beginner')
  const [nom, setNom] = useState(classe?.nom ?? '')
  const [creneau, setCreneau] = useState<CreneauClasse>(classe?.creneau ?? 'soir')
  const [teacherId, setTeacherId] = useState(classe?.teacher_id ?? '')
  const [dateDebut, setDateDebut] = useState(classe?.date_debut ?? '')
  const [dateFin, setDateFin] = useState(classe?.date_fin ?? '')
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const enModification = !!classe
  /* Élèves à faire rejoindre la classe DÈS SA CRÉATION — demande client du 2026-10-30. Réservé à
     la création : une classe existante se remplit par « Déplacer un étudiant » depuis la classe
     de départ, qui sait, lui, qui il retire et d'où. */
  const { eligibles, loading: chargementEligibles } = useEtudiantsForfaitTermine(
    enModification ? undefined : cohorte.etablissement_id,
  )
  const [elevesARejoindre, setElevesARejoindre] = useState<string[]>([])

  /* Les créneaux encore proposés, plus celui que la classe porte déjà même s'il a été retiré
     de l'offre depuis (0150) : sans lui, rouvrir une classe ancienne changerait son horaire en
     silence au premier enregistrement. */
  const creneauxProposes = creneauxClasses.filter((c) => c.actif || c.cle === classe?.creneau)

  async function enregistrer() {
    if (!profile && !enModification) return
    setEnCours(true)
    setErreur(null)
    const champs = {
      niveau,
      nom: nom.trim() || null,
      creneau,
      teacher_id: teacherId || null,
      date_debut: dateDebut || null,
      date_fin: dateFin || null,
    }
    if (enModification) {
      const { error } = await supabase.from('cohort_classes').update(champs).eq('id', classe.id)
      setEnCours(false)
      if (error) {
        setErreur(error.message)
        return
      }
      onEnregistre()
      return
    }

    const { data: creee, error } = await supabase
      .from('cohort_classes')
      .insert({
        ...champs,
        cohort_id: cohorte.id,
        etablissement_id: cohorte.etablissement_id,
        created_by_profile_id: profile!.id,
      })
      .select('id')
      .single()
    if (error || !creee) {
      setEnCours(false)
      setErreur(error?.message ?? 'La création de la classe a échoué.')
      return
    }

    /* Les élèves choisis rejoignent la classe par la MÊME route que le déplacement : elle seule
       solde leur forfait, en ouvre un neuf sur cette classe et revérifie les deux conditions
       posées par le client (déjà en collectif, forfait entièrement consommé). La classe, elle,
       est bel et bien créée — un échec ici le dit sans la défaire. */
    if (elevesARejoindre.length > 0 && session) {
      const reponse = await fetch('/api/admin/deplacer-etudiants-classe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
        body: JSON.stringify({ classeCibleId: creee.id, studentIds: elevesARejoindre }),
      })
      const resultat = (await reponse.json().catch(() => ({}))) as { error?: string }
      if (!reponse.ok) {
        setEnCours(false)
        setErreur(`La classe a bien été créée, mais l'ajout des étudiants a échoué : ${resultat.error ?? 'erreur inconnue'}`)
        onEnregistre()
        return
      }
    }

    setEnCours(false)
    onEnregistre()
  }

  return (
    <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h4 style={{ fontSize: 13, color: 'var(--ink)', margin: 0 }}>{enModification ? 'Modifier la classe' : 'Nouvelle classe'}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Niveau</label>
          <select value={niveau} onChange={(e) => setNiveau(e.target.value as NiveauClasse)} style={champStyle}>
            {(Object.keys(LABEL_NIVEAU_CLASSE) as NiveauClasse[]).map((n) => (
              <option key={n} value={n}>
                {LABEL_NIVEAU_CLASSE[n]}
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Étiquette (optionnel)</label>
          <input placeholder="Ex. Beginner — groupe 2" value={nom} onChange={(e) => setNom(e.target.value)} style={champStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Créneau</label>
          <select value={creneau} onChange={(e) => setCreneau(e.target.value)} style={champStyle}>
            {creneauxProposes.length === 0 && <option value={creneau}>{libelleCreneau(creneauxClasses, creneau)}</option>}
            {creneauxProposes.map((c) => (
              <option key={c.cle} value={c.cle}>
                {c.libelle} · {c.heure.slice(0, 5)}
                {c.actif ? '' : ' (retiré)'}
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Professeur</label>
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} style={champStyle}>
            <option value="">À désigner plus tard</option>
            {professeurs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.prenom} {p.nom}
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Début de la période (optionnel)</label>
          <ChampDate type="date" value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} style={champStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>Fin de la période (optionnel)</label>
          <ChampDate type="date" value={dateFin} onChange={(e) => setDateFin(e.target.value)} style={champStyle} />
        </div>
      </div>

      {/* Zone de recherche d'étudiants — demande client du 2026-10-30, capture à l'appui, avec
          le mécanisme d'un destinataire d'e-mail Outlook (ChampSelectionPersonnes). L'instruction
          est affichée telle que le client l'a demandée (« à mettre comme instruction ») : la
          liste proposée est DÉJÀ filtrée, mais sans la dire, une absence passerait pour un bug. */}
      {!enModification && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--border-soft)', paddingTop: 12 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-2)' }}>
            Ajouter des étudiants déjà inscrits (optionnel)
          </label>
          <p style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.6 }}>
            Seuls les étudiants déjà inscrits en cours collectif <strong>et</strong> ayant consommé toutes les heures de
            leur forfait peuvent rejoindre une nouvelle classe. Leur compteur d’heures repart de zéro et suit les séances
            de cette classe, sur un nouveau forfait ; les heures déjà faites restent inscrites à leur dossier.
          </p>
          <ChampSelectionPersonnes
            personnes={eligibles.map((e) => ({
              id: e.profil.id,
              libelle: `${e.profil.prenom ?? ''} ${e.profil.nom ?? ''}`.trim() || 'Sans nom',
              detail: e.origine,
              initiales: initiales(e.profil),
              photoPath: e.profil.photo_path,
            }))}
            selection={elevesARejoindre}
            onChange={setElevesARejoindre}
            placeholder="Rechercher un étudiant…"
            messageAucunResultat={
              chargementEligibles
                ? 'Chargement…'
                : eligibles.length === 0
                  ? 'Aucun étudiant n’a encore terminé son forfait collectif.'
                  : 'Aucun étudiant ne correspond à cette recherche.'
            }
            maximum={CAPACITE_MAX_CLASSE}
          />
        </div>
      )}

      {erreur && <p style={{ color: 'var(--danger)', fontSize: 12 }}>{erreur}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          onClick={onAnnuler}
          style={{ flexGrow: 1, fontSize: 12, padding: 9, borderRadius: 999, border: '1px solid var(--border)', background: 'transparent', color: 'var(--ink-2)', cursor: 'pointer' }}
        >
          Annuler
        </button>
        <button
          onClick={enregistrer}
          disabled={enCours}
          className="btn-shine"
          style={{ flexGrow: 1, fontSize: 12, padding: 9, background: 'var(--accent-gradient)', color: '#1b1510', opacity: enCours ? 0.6 : 1 }}
        >
          {enCours ? 'Enregistrement…' : enModification ? 'Enregistrer' : 'Créer la classe'}
        </button>
      </div>
    </div>
  )
}
