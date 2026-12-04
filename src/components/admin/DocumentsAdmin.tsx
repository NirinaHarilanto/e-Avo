import { correspondARecherche } from '../../lib/recherche'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { AdminLayout } from '../layout/AdminLayout'
import { useEtudiants } from '../../hooks/useEtudiants'
import { useProfesseurs } from '../../hooks/useProfesseurs'
import { useDocuments } from '../../hooks/useDocuments'
import { useSessionReports } from '../../hooks/useSessionReports'
import { useProfileContext } from '../../context/ProfileContext'
import { supabase } from '../../lib/supabaseClient'
import { UploaderDocument } from '../documents/UploaderDocument'
import { ListeDocuments } from '../documents/ListeDocuments'
import { ExplorateurDocuments } from '../documents/ExplorateurDocuments'
import { GestionAccesDocument } from '../documents/GestionAccesDocument'
import type { Database } from '../../types/database.types'
import { EnTetePage } from '../ui/EnTetePage'
import { GroupeSection } from '../ui/Section'
import { Onglets } from '../ui/Onglets'
import { ListeComptesRendus } from '../shared/ListeComptesRendus'
import { ChampRecherche } from '../ui/BarreOutils'
import { EtatVide } from '../ui/EtatVide'
import { EtatChargement, MessageErreur, MessageInfo } from '../ui/Etats'
import { boutonSecondaireStyle } from '../ui/Boutons'
import { champStyle, etiquetteStyle } from '../ui/Champ'
import { ChampDate } from '../ui/ChampDate'
import { PhotoOuInitiales } from '../ui/PhotoOuInitiales'

type Profile = Database['public']['Tables']['profiles']['Row']
type Document = Database['public']['Tables']['documents']['Row']
type Onglet = 'etudiants' | 'professeurs' | 'partageables' | 'comptes_rendus' | 'confidentiels'

const ONGLETS: { value: Onglet; label: string }[] = [
  { value: 'etudiants', label: 'Étudiants' },
  { value: 'professeurs', label: 'Professeurs' },
  { value: 'partageables', label: 'Partageables' },
  { value: 'comptes_rendus', label: 'Comptes rendus' },
  { value: 'confidentiels', label: 'Confidentiels' },
]

export function DocumentsAdmin() {
  const { profile } = useProfileContext()
  const { etudiants, loading: chargementEtudiants } = useEtudiants()
  const { professeurs, loading: chargementProfesseurs } = useProfesseurs()
  const [onglet, setOnglet] = useState<Onglet>('etudiants')
  const [selectionneId, setSelectionneId] = useState<string | null>(null)
  const [recherche, setRecherche] = useState('')

  const personnes = onglet === 'etudiants' ? etudiants : professeurs
  const loading = onglet === 'etudiants' ? chargementEtudiants : chargementProfesseurs
  const filtres = useMemo(
    () => personnes.filter((p) => correspondARecherche(`${p.prenom ?? ''} ${p.nom ?? ''}`, recherche)),
    [personnes, recherche],
  )
  const selectionne = personnes.find((p) => p.id === selectionneId) ?? null

  return (
    <AdminLayout actif="Documents">
      <EnTetePage
        titre="Documents"
        actions={
          <Onglets
            etiquette="Catégories de documents"
            actif={onglet}
            onChange={(valeur) => {
              setOnglet(valeur)
              setSelectionneId(null)
            }}
            onglets={ONGLETS}
          />
        }
      />

      {(onglet === 'etudiants' || onglet === 'professeurs') && (
        <div className="grille-maitre-detail">
          <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <ChampRecherche
              valeur={recherche}
              onChange={setRecherche}
              placeholder={onglet === 'etudiants' ? 'Rechercher un étudiant…' : 'Rechercher un professeur…'}
            />
            {loading && <EtatChargement lignes={4} hauteur={62} />}
            {!loading && filtres.length === 0 && (
              <EtatVide
                compact
                icone={recherche ? 'recherche' : onglet === 'etudiants' ? 'etudiants' : 'professeurs'}
                titre={recherche ? 'Aucun résultat' : 'Personne à afficher'}
                description={
                  recherche
                    ? `Aucun nom ne correspond à « ${recherche} ».`
                    : `Aucun ${onglet === 'etudiants' ? 'étudiant' : 'professeur'} n’est encore enregistré dans l’établissement.`
                }
              />
            )}
            {filtres.map((personne) => (
              <button
                key={personne.id}
                onClick={() => setSelectionneId(personne.id)}
                aria-current={personne.id === selectionneId ? 'true' : undefined}
                className="carte-ligne"
                style={{
                  textAlign: 'left',
                  borderRadius: 14,
                  border: personne.id === selectionneId ? '1px solid rgba(169,140,255,.5)' : '1px solid var(--border)',
                  background: 'var(--surface)',
                  padding: '13px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  color: 'inherit',
                }}
              >
                <span style={{ width: 38, height: 38, borderRadius: 999, background: 'var(--voile, rgba(255,255,255,.06))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-blue)', fontSize: 13, fontWeight: 800, flexShrink: 0 }}>
                  <PhotoOuInitiales personne={personne} />
                </span>
                <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
                  {personne.prenom} {personne.nom}
                </span>
              </button>
            ))}
          </aside>

          <div style={{ minWidth: 0 }}>
            {selectionne && profile ? (
              <PanneauDocuments personne={selectionne} etablissementId={profile.etablissement_id} />
            ) : (
              <EtatVide
                icone="documents"
                titre="Sélectionnez une personne"
                description="Choisissez un nom dans la liste de gauche pour consulter ses documents et en déposer de nouveaux."
              />
            )}
          </div>
        </div>
      )}

      {onglet === 'partageables' && profile && <PanneauPartageables etablissementId={profile.etablissement_id} adminId={profile.id} />}
      {onglet === 'comptes_rendus' && <PanneauComptesRendus />}
      {onglet === 'confidentiels' && profile && <PanneauConfidentiels etablissementId={profile.etablissement_id} adminId={profile.id} />}
    </AdminLayout>
  )
}

function PanneauDocuments({ personne, etablissementId }: { personne: Profile; etablissementId: string }) {
  const { documents, loading, erreur, recharger } = useDocuments(personne.id)

  return (
    <GroupeSection
      titre={`Documents de ${personne.prenom} ${personne.nom}`}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {erreur && <MessageErreur>{erreur}</MessageErreur>}
        {loading ? (
          <EtatChargement lignes={3} hauteur={52} />
        ) : (
          /* L'admin peut réorganiser l'arborescence de la personne : sa policy `all` (0058) le
             lui permet, et c'est lui qu'on sollicite quand un dossier a été mal rangé. */
          <ExplorateurDocuments
            documents={documents}
            ownerProfileId={personne.id}
            etablissementId={etablissementId}
            peutSupprimer={() => true}
            /* L'administration partage la vue de n'importe quelle pièce qu'elle voit (0110) : c'est
               son métier de faire circuler une attestation ou un support, et la règle d'origine —
               « seulement ses propres fichiers » — lui retirait le bouton partout, puisqu'elle
               consulte toujours l'espace de quelqu'un d'autre. */
            peutPartager={() => true}
            onChange={recharger}
            messageVide={`Aucune pièce au dossier de ${personne.prenom}. Créez un dossier pour organiser son espace, ou déposez directement un fichier.`}
          />
        )}
      </div>
    </GroupeSection>
  )
}

function PanneauPartageables({ etablissementId, adminId }: { etablissementId: string; adminId: string }) {
  const [documents, setDocuments] = useState<Document[]>([])
  const [loading, setLoading] = useState(true)

  const charger = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase.from('documents').select('*').eq('etablissement_wide', true).order('created_at', { ascending: false })
    setDocuments(data ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    charger()
  }, [charger])

  return (
    <GroupeSection
      titre="Documents partageables"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Corrigé le 2026-10-31 — le texte d'origine disait l'inverse de l'exigence de base du
            client : « tout dossier ici est partageable mais pas immédiatement visible par tous
            les étudiants et professeurs. Le détenteur de l'espace est libre de donner une vue
            du document à une autre personne ». Un fichier déposé ici reste dans VOTRE espace,
            exactement comme n'importe quel autre document que vous déposez ; seul le bouton
            « Partager » de chaque fichier en donne la vue à quelqu'un, une personne à la fois —
            la même règle que partout ailleurs dans l'application (0111 : « tout utilisateur
            voyant un document peut en ajouter la vue à un autre »). Rien n'est donc jamais
            visible de tout l'établissement d'un seul coup. */}
        <MessageInfo>
          Les fichiers déposés ici restent dans votre espace, comme vos autres documents. Partagez-les un par un,
          avec le bouton « Partager » de chaque fichier, pour en donner la vue à une personne précise.
        </MessageInfo>
        {loading ? (
          <EtatChargement lignes={3} hauteur={52} />
        ) : (
          /* Arborescence depuis le 2026-10-31 (0149), là où cet onglet n'affichait qu'une liste
             plate : la bibliothèque commune grossit vague après vague et le client demande de
             pouvoir la ranger en dossiers et sous-dossiers. L'explorateur est le même que partout
             ailleurs, en portée « établissement » — les dossiers appartiennent à l'établissement
             et non à l'admin connecté, pour que ses collègues voient le même classement. */
          <ExplorateurDocuments
            documents={documents}
            ownerProfileId={adminId}
            etablissementId={etablissementId}
            portee="etablissement"
            titreRacine="Documents partageables"
            etablissementWide
            peutSupprimer={() => true}
            /* Un document partageable est déjà visible de tout l'établissement : le partage sert
               ici à le POUSSER nommément chez quelqu'un, qui le retrouve dans « Mes fichiers
               partagés » avec un mot d'accompagnement, au lieu d'avoir à le chercher. */
            peutPartager={() => true}
            onChange={charger}
            messageVide="Aucun document partagé pour l’instant. Déposez ici les supports que tout l’établissement doit pouvoir consulter."
          />
        )}
      </div>
    </GroupeSection>
  )
}

/* Rangés en liste pliable/dépliable (un seul ouvert à la fois, comme la liste des accès
   confidentiels plus bas) avec filtre par personne concernée et par date — demande client du
   2026-09-23 : la liste, jusqu'ici entièrement dépliée, devenait vite trop longue à parcourir dès
   que les professeurs accumulaient des comptes rendus. */
function PanneauComptesRendus() {
  const { comptesRendus, loading, erreur, recharger } = useSessionReports()
  const [recherchePersonne, setRecherchePersonne] = useState('')
  const [dateDebut, setDateDebut] = useState('')
  const [dateFin, setDateFin] = useState('')

  const filtres = useMemo(() => {
    const rechercheNormalisee = recherchePersonne.trim().toLowerCase()
    return comptesRendus.filter(({ session, professeur, participants }) => {
      if (rechercheNormalisee) {
        const personnes = [professeur, ...participants].filter((p): p is Profile => !!p)
        const correspond = personnes.some((p) => correspondARecherche(`${p.prenom ?? ''} ${p.nom ?? ''}`, recherchePersonne))
        if (!correspond) return false
      }
      if (dateDebut || dateFin) {
        if (!session) return false
        const jour = session.debut.slice(0, 10)
        if (dateDebut && jour < dateDebut) return false
        if (dateFin && jour > dateFin) return false
      }
      return true
    })
  }, [comptesRendus, recherchePersonne, dateDebut, dateFin])

  if (loading) return <EtatChargement lignes={3} hauteur={96} />
  if (erreur) return <MessageErreur>{erreur}</MessageErreur>
  if (comptesRendus.length === 0) {
    return (
      <EtatVide
        icone="documents"
        titre="Aucun compte rendu pour le moment"
        description="Les comptes rendus sont rédigés par les professeurs depuis leur agenda, après avoir clôturé une séance. Ils apparaissent ici automatiquement et sont visibles par les élèves concernés."
      />
    )
  }

  const filtresActifs = !!(recherchePersonne || dateDebut || dateFin)

  return (
    <GroupeSection
      titre="Comptes rendus de séances"
    >
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flexGrow: 1, minWidth: 220 }}>
          <ChampRecherche valeur={recherchePersonne} onChange={setRecherchePersonne} placeholder="Filtrer par professeur ou élève…" />
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={etiquetteStyle}>Du</span>
          <ChampDate type="date" value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} style={champStyle} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={etiquetteStyle}>Au</span>
          <ChampDate type="date" value={dateFin} onChange={(e) => setDateFin(e.target.value)} style={champStyle} />
        </label>
        {filtresActifs && (
          <button
            type="button"
            onClick={() => {
              setRecherchePersonne('')
              setDateDebut('')
              setDateFin('')
            }}
            style={{ ...boutonSecondaireStyle, alignSelf: 'stretch' }}
          >
            Réinitialiser
          </button>
        )}
      </div>

      {filtres.length === 0 ? (
        <EtatVide
          compact
          icone="recherche"
          titre="Aucun résultat"
          description="Aucun compte rendu ne correspond à ces filtres."
        />
      ) : (
        <ListeComptesRendus
          comptesRendus={filtres}
          loading={false}
          titreVide="Aucun compte rendu pour le moment"
          descriptionVide="Les comptes rendus sont rédigés par les professeurs depuis leur agenda, après avoir clôturé une séance."
          actionsParLigne={({ rapport }) => <BoutonSupprimerCompteRendu rapportId={rapport.id} onSupprime={recharger} />}
        />
      )}
    </div>
    </GroupeSection>
  )
}

/* Suppression d'un compte rendu (0087, demande client du 2026-09-30 : « rajoute la possibilité
   de supprimer un compte rendu de séance »). Le professeur auteur peut déjà le faire depuis son
   propre calendrier (session_reports_teacher_all, 0033) ; l'admin n'avait jusqu'ici qu'une
   lecture seule ici, d'où la route dédiée en clé de service. */
function BoutonSupprimerCompteRendu({ rapportId, onSupprime }: { rapportId: string; onSupprime: () => void }) {
  const [enCours, setEnCours] = useState(false)

  async function supprimer(e: React.MouseEvent) {
    e.stopPropagation()
    const jeton = await jetonAcces()
    if (!jeton) return
    if (!window.confirm('Supprimer ce compte rendu ? Les supports de cours qui y sont joints seront supprimés avec lui.')) return
    setEnCours(true)
    const reponse = await fetch('/api/admin/supprimer-compte-rendu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` },
      body: JSON.stringify({ rapportId }),
    })
    setEnCours(false)
    if (!reponse.ok) {
      const corps = await reponse.json().catch(() => null)
      window.alert(corps?.error ?? 'La suppression a échoué.')
      return
    }
    onSupprime()
  }

  return (
    <button
      type="button"
      onClick={supprimer}
      disabled={enCours}
      style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 999, padding: '7px 13px', cursor: 'pointer', opacity: enCours ? 0.6 : 1 }}
    >
      {enCours ? 'Suppression…' : 'Supprimer'}
    </button>
  )
}

function PanneauConfidentiels({ etablissementId, adminId }: { etablissementId: string; adminId: string }) {
  const [documents, setDocuments] = useState<Document[]>([])
  const [loading, setLoading] = useState(true)
  const [accesOuvert, setAccesOuvert] = useState<string | null>(null)

  const charger = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase.from('documents').select('*').eq('categorie', 'confidentiel').order('created_at', { ascending: false })
    setDocuments(data ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    charger()
  }, [charger])

  return (
    <GroupeSection
      titre="Documents confidentiels"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <MessageInfo>
          La confidentialité est appliquée par la base de données elle-même, pas seulement par l’affichage : un autre
          administrateur de l’établissement ne verra pas ces fichiers tant que vous ne l’aurez pas ajouté à leur liste
          d’accès.
        </MessageInfo>
        <UploaderDocument ownerProfileId={adminId} etablissementId={etablissementId} forcerCategorie="confidentiel" onUploade={charger} />
        {loading ? (
          <EtatChargement lignes={2} hauteur={64} />
        ) : documents.length === 0 ? (
          <EtatVide
            icone="documents"
            titre="Aucun document confidentiel"
            description="Déposez un fichier ci-dessus, puis utilisez « Gérer les accès » pour désigner qui pourra le consulter."
          />
        ) : (
          <div className="card" style={{ padding: 20 }}>
            {documents.map((d) => (
              <div key={d.id} style={{ borderBottom: '1px solid var(--border-soft)', paddingBottom: 10, marginBottom: 10 }}>
                {/* « Partager » et « Gérer les accès » aboutissent au même résultat — rendre le
                    fichier visible de quelqu'un — par deux chemins volontairement conservés : la
                    liste d'accès (0033) sert à ouvrir un confidentiel à un groupe durable, le
                    partage (0059) à le transmettre à une personne avec un mot, et à le lui faire
                    apparaître dans « Mes fichiers partagés ». */}
                <ListeDocuments documents={[d]} peutSupprimer={() => true} peutPartager={() => true} onChange={charger} />
                <button
                  onClick={() => setAccesOuvert((v) => (v === d.id ? null : d.id))}
                  style={{ ...boutonSecondaireStyle, border: 'none', padding: '4px 0', marginTop: 6, fontSize: 11.5 }}
                >
                  {accesOuvert === d.id ? 'Masquer les accès' : 'Gérer les accès'}
                </button>
                {accesOuvert === d.id && <GestionAccesDocument documentId={d.id} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </GroupeSection>
  )
}
