import { useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { LIBELLE_JALON } from '../../lib/jalonsParcours'
import { useAvisProfesseur, type AvisSurProfesseur } from '../../hooks/useAvisProfesseur'
import { Modale } from '../ui/Modale'
import { Bouton, boutonPrimaireStyle } from '../ui/Boutons'
import { ChampSelectionPersonnes, type PersonneSelectionnable } from '../ui/ChampSelectionPersonnes'
import { EtatChargement, MessageErreur } from '../ui/Etats'
import { EtatVide } from '../ui/EtatVide'
import { Etoiles } from '../etudiants/Etoiles'

interface Resultat {
  studentId: string
  nom: string
  enquetePosee: boolean
  emailEnvoye: boolean
  raison?: string
}

function dateCourte(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
}

/* Un avis reçu. Le COMMENTAIRE est ce qui manquait le plus : le disque de `KpiSatisfaction` ne
   dit que la répartition des notes, or c'est la phrase de l'élève qui explique pourquoi il a mis
   trois étoiles. Il est donc affiché en entier, jamais tronqué. */
function Avis({ avis }: { avis: AvisSurProfesseur }) {
  const { jalon, eleve } = avis
  const nom = [eleve?.prenom, eleve?.nom].filter(Boolean).join(' ') || 'Élève supprimé'

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 14px',
        borderRadius: 12,
        border: '1px solid var(--border)',
        background: 'var(--surface-alt)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{nom}</span>
        <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
          {LIBELLE_JALON[jalon.jalon]} · {dateCourte(jalon.repondu_le)}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--muted)' }}>
          Satisfaction <Etoiles valeur={jalon.note_globale ?? 0} />
        </span>
        {/* La note de pédagogie est facultative : ne rien afficher plutôt que « 0 étoile », qui
            se lirait comme un avis catastrophique alors que l'élève n'a tout simplement pas
            répondu à cette question. */}
        {jalon.note_pedagogie !== null && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--muted)' }}>
            Pédagogie <Etoiles valeur={jalon.note_pedagogie} />
          </span>
        )}
      </div>

      {jalon.commentaire && (
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, color: 'var(--ink-2)', whiteSpace: 'pre-wrap' }}>
          « {jalon.commentaire} »
        </p>
      )}
    </div>
  )
}

/**
 * Résultats des enquêtes de satisfaction d'un professeur, et envoi d'une nouvelle enquête —
 * demande client du 2026-12-04 : « un bouton dans le bloc satisfaction des élèves qui permet à
 * l'admin de voir les résultats d'enquête de satisfaction dans un pop-up. Dans le même pop-up, on
 * devrait pouvoir envoyer une enquête de satisfaction à un ou plusieurs étudiants du professeur. »
 *
 * Les deux moitiés vivent bien dans la MÊME fenêtre, et dans cet ordre : on lit d'abord ce qu'on
 * a, on décide ensuite à qui demander. Les enquêtes déjà envoyées et sans réponse sont montrées
 * entre les deux — c'est ce qui évite de redemander son avis à quelqu'un qui en a déjà une
 * ouverte.
 */
export function AvisProfesseurModale({
  teacherId,
  nomProfesseur,
  eleves,
  onFermer,
}: {
  teacherId: string
  nomProfesseur: string
  /* Les élèves de ce professeur, tels que la fiche les connaît déjà — la fenêtre ne va pas les
     rechercher elle-même. */
  eleves: PersonneSelectionnable[]
  onFermer: () => void
}) {
  const { avis, loading, recharger } = useAvisProfesseur(teacherId)
  const [selection, setSelection] = useState<string[]>([])
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [resultats, setResultats] = useState<Resultat[] | null>(null)

  async function envoyer() {
    setEnvoiEnCours(true)
    setErreur(null)
    setResultats(null)
    const reponse = await fetch('/api/admin/envoyer-enquete-satisfaction', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await jetonAcces()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ teacherId, studentIds: selection }),
    }).catch(() => null)
    const corps = (await reponse?.json().catch(() => null)) as { error?: string; resultats?: Resultat[] } | null
    setEnvoiEnCours(false)

    if (!reponse?.ok) {
      setErreur(corps?.error ?? "L'envoi a échoué.")
      return
    }
    setResultats(corps?.resultats ?? [])
    setSelection([])
    /* Les enquêtes qui viennent d'être posées rejoignent « en attente de réponse » : la fenêtre
       doit le montrer tout de suite, sinon l'admin peut renvoyer la même enquête deux fois. */
    recharger()
  }

  const dejaSollicites = new Set(avis.enAttente.map((a) => a.jalon.student_id))

  return (
    <Modale titre={`Enquêtes de satisfaction — ${nomProfesseur}`} onFermer={onFermer} largeurMax={620}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--ink-2)' }}>
            Avis reçus {avis.repondus.length > 0 && `(${avis.repondus.length})`}
          </h3>
          {loading ? (
            <EtatChargement lignes={2} hauteur={76} />
          ) : avis.repondus.length === 0 ? (
            <EtatVide
              compact
              icone="etoile"
              titre="Aucun avis pour le moment"
              description="Les réponses apparaîtront ici dès qu’un élève aura rempli son enquête."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {avis.repondus.map((a) => (
                <Avis key={a.jalon.id} avis={a} />
              ))}
            </div>
          )}
        </section>

        {avis.enAttente.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--ink-2)' }}>
              En attente de réponse ({avis.enAttente.length})
            </h3>
            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--muted)' }}>
              {avis.enAttente
                .map((a) => {
                  const nom = [a.eleve?.prenom, a.eleve?.nom].filter(Boolean).join(' ') || 'Élève supprimé'
                  return `${nom} (envoyée le ${dateCourte(a.jalon.declenche_le)})`
                })
                .join(' · ')}
            </p>
          </section>
        )}

        <section style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--ink-2)' }}>Envoyer une enquête</h3>
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--muted)' }}>
            L’enquête s’ouvre dans l’espace de l’élève à sa prochaine connexion, et un e-mail l’y invite.
          </p>
          {eleves.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted-2)' }}>
              Ce professeur n’a aucun élève rattaché : il n’y a personne à solliciter.
            </p>
          ) : (
            <>
              <ChampSelectionPersonnes
                personnes={eleves.map((e) => ({
                  ...e,
                  /* Dire ici qu'une enquête attend déjà sa réponse, plutôt que de retirer
                     l'élève de la liste : l'administration peut vouloir relancer, c'est son
                     choix — mais elle doit le faire en le sachant. */
                  detail: dejaSollicites.has(e.id) ? 'Une enquête attend déjà sa réponse' : e.detail,
                }))}
                selection={selection}
                onChange={setSelection}
                placeholder="Rechercher un étudiant…"
                messageAucunResultat="Aucun élève de ce professeur ne correspond."
                desactive={envoiEnCours}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Bouton
                  onClick={envoyer}
                  enCours={envoiEnCours}
                  disabled={selection.length === 0}
                  className="btn-shine"
                  style={{ ...boutonPrimaireStyle, fontSize: 12.5, padding: '9px 16px', borderRadius: 12 }}
                  libelle={
                    selection.length > 1 ? `Envoyer à ${selection.length} étudiants` : 'Envoyer l’enquête'
                  }
                  libelleEnCours="Envoi…"
                />
              </div>
            </>
          )}

          {erreur && <MessageErreur>{erreur}</MessageErreur>}

          {/* Le compte rendu d'envoi, élève par élève. Une enquête posée dont l'e-mail n'est pas
              parti n'est PAS un échec — l'élève la verra dans son espace — mais l'administration
              doit le savoir pour le lui dire de vive voix. */}
          {resultats && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {resultats.map((r) => (
                <span key={r.studentId} style={{ fontSize: 12, lineHeight: 1.55, color: r.enquetePosee ? 'var(--ink-2)' : 'var(--danger)' }}>
                  <strong>{r.nom}</strong>{' '}
                  {r.enquetePosee
                    ? r.emailEnvoye
                      ? '— enquête envoyée, e-mail parti.'
                      : `— enquête posée dans son espace. ${r.raison ?? ''}`
                    : `— non envoyée. ${r.raison ?? ''}`}
                </span>
              ))}
            </div>
          )}
        </section>
      </div>
    </Modale>
  )
}
