import { useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { useProfileContext } from '../../context/ProfileContext'
import type { Database } from '../../types/database.types'
import { champStyle } from '../ui/Champ'
import { MessageErreur } from '../ui/Etats'
import { intituleAccentStyle } from './SectionRepliable'

type Session = Database['public']['Tables']['sessions']['Row']
type SessionEnrollment = Database['public']['Tables']['session_enrollments']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export type InscriptionEmargee = SessionEnrollment & { etudiant: Profile | null }

const etiquetteStyle = intituleAccentStyle()

/** Qui a le droit de reprendre l'émargement d'une séance clôturée : l'administration, et le
 * professeur DE CETTE SÉANCE — jamais un autre professeur (un élève peut en avoir plusieurs
 * depuis 0138), jamais l'élève. Le serveur repose exactement la même question
 * (api/professeur/corriger-presence.ts) : cette fonction décide de ce qu'on AFFICHE, pas de ce
 * qu'on autorise. */
export function peutCorrigerEmargement(session: Session, profile: Profile | null): boolean {
  if (!profile) return false
  if (profile.role === 'admin_etablissement') return true
  return profile.role === 'professeur' && session.teacher_id === profile.id
}

/* Émargement d'une séance terminée : qui était là, et — pour l'administration et le professeur
   de la séance — la possibilité de le corriger après coup.
 *
 * Demande client du 2026-12-04 : « il faudrait que sur le pop-up, les étudiants concernés par la
 * séance soient visibles et leur présence soit modifiable par le professeur concerné et l'admin
 * même si la séance est clôturée ». Jusque-là, l'émargement se figeait à la clôture — CarteSeance
 * le disait en toutes lettres, « jamais modifiable depuis ici » — et le pop-up admin ne le
 * montrait même pas.
 *
 * Partagé entre la carte du professeur et la fiche de l'admin pour que les deux écrans posent les
 * mêmes cases et appellent la même route : c'est la seule façon qu'ils ne divergent pas, comme
 * CarteSeance et le planning de classe partagent déjà leur clôture. */
export function PresenceSeance({
  session,
  inscriptions,
  onChange,
}: {
  session: Session
  inscriptions: InscriptionEmargee[]
  /* Rechargement de l'écran appelant : les heures ont pu bouger, et l'assiduité avec. */
  onChange?: () => void
}) {
  const { profile } = useProfileContext()
  const modifiable = peutCorrigerEmargement(session, profile)

  const [edition, setEdition] = useState(false)
  const [presences, setPresences] = useState<Record<string, boolean>>({})
  const [justificatif, setJustificatif] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [resultat, setResultat] = useState<string | null>(null)

  if (inscriptions.length === 0) return null

  /* `present` vaut `null` sur une séance clôturée avant que l'émargement n'existe : affiché
     « — », et traité comme PRÉSENT si on le corrige, puisque l'heure a bien été décomptée. */
  const valeurAffichee = (i: InscriptionEmargee) => presences[i.student_id] ?? i.present ?? true

  function ouvrirEdition() {
    setPresences(Object.fromEntries(inscriptions.map((i) => [i.student_id, i.present ?? true])))
    setJustificatif('')
    setErreur(null)
    setResultat(null)
    setEdition(true)
  }

  const change = inscriptions.some((i) => (i.present ?? true) !== valeurAffichee(i))

  async function enregistrer() {
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/professeur/corriger-presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
      body: JSON.stringify({
        sessionId: session.id,
        presences: inscriptions.map((i) => ({ studentId: i.student_id, present: valeurAffichee(i) })),
        justificatif: justificatif.trim() || undefined,
      }),
    })
    const corps = (await reponse.json().catch(() => ({}))) as {
      error?: string
      heuresAjoutees?: number
      heuresRetirees?: number
      heuresInchangees?: boolean
    }
    setEnCours(false)
    if (!reponse.ok) {
      setErreur(corps.error ?? 'La correction a échoué.')
      return
    }
    setEdition(false)
    const ajoutees = corps.heuresAjoutees ?? 0
    const retirees = corps.heuresRetirees ?? 0
    setResultat(
      corps.heuresInchangees
        ? 'Émargement corrigé. Les heures d’un cours collectif ne dépendent pas de la présence : aucun forfait n’a bougé.'
        : ajoutees > 0 && retirees > 0
          ? 'Émargement corrigé, et les forfaits concernés mis à jour.'
          : ajoutees > 0
            ? 'Émargement corrigé, et l’heure décomptée du forfait concerné.'
            : 'Émargement corrigé, et l’heure rendue au forfait concerné.',
    )
    onChange?.()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-soft)', paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <span style={etiquetteStyle}>Présence</span>
        {modifiable && !edition && (
          /* Même pied discret que « Modifier » sous les heures suivies : un lien, pas un bouton —
             cette section informe d'abord, la correction reste l'exception. */
          <button
            type="button"
            onClick={ouvrirEdition}
            style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--accent-gold, #e9cf94)', background: 'transparent', border: 'none', padding: 0, cursor: 'pointer' }}
          >
            Corriger l’émargement
          </button>
        )}
      </div>

      {inscriptions.map((i) =>
        edition ? (
          <label
            key={i.student_id}
            style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, color: 'var(--ink)', cursor: 'pointer' }}
          >
            <input
              type="checkbox"
              checked={valeurAffichee(i)}
              onChange={(e) => setPresences((p) => ({ ...p, [i.student_id]: e.target.checked }))}
            />
            {i.etudiant?.prenom} {i.etudiant?.nom}
          </label>
        ) : (
          <div
            key={i.student_id}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 13, color: 'var(--ink)' }}
          >
            <span>
              {i.etudiant?.prenom} {i.etudiant?.nom}
            </span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: i.present ? 'var(--accent-teal)' : i.present === false ? 'var(--danger)' : 'var(--muted)',
              }}
            >
              {i.present ? 'Présent(e)' : i.present === false ? 'Absent(e)' : '—'}
            </span>
          </div>
        ),
      )}

      {edition && (
        <>
          {/* Ce que la correction va changer, DIT AVANT de valider : hors cours collectif, une
              case décochée retire une heure du forfait de l'élève, et une case recochée la
              remet. Sur une séance de vague, la présence ne commande pas les heures — le
              programme avance au rythme du groupe (règle du 2026-09-23). */}
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--muted-2)', lineHeight: 1.5 }}>
            {session.cohort_id
              ? 'Cours collectif : les heures suivent le rythme du groupe, elles ne changeront pas. Seule l’assiduité affichée est corrigée.'
              : 'Le forfait de l’élève suit : une absence lui rend son heure, une présence la lui décompte. Le crédit du professeur, lui, ne bouge pas — le cours a été donné.'}
          </p>

          <textarea
            value={justificatif}
            onChange={(e) => setJustificatif(e.target.value)}
            rows={2}
            placeholder="Motif de la correction (facultatif) — conservé dans l’historique de la séance"
            style={{ ...champStyle, resize: 'vertical', fontFamily: 'inherit' }}
          />

          {erreur && <MessageErreur>{erreur}</MessageErreur>}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setEdition(false)}
              disabled={enCours}
              style={{ fontSize: 12.5, padding: '8px 14px', borderRadius: 999, border: '1px solid var(--border)', background: 'transparent', color: 'var(--ink-2)', cursor: 'pointer' }}
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={enregistrer}
              disabled={enCours || !change}
              className="btn-shine"
              style={{ fontSize: 12.5, padding: '8px 14px', borderRadius: 999, border: 'none', background: 'var(--accent-gradient)', color: '#1b1510', cursor: 'pointer', opacity: enCours || !change ? 0.6 : 1 }}
            >
              {enCours ? 'Enregistrement…' : 'Enregistrer l’émargement'}
            </button>
          </div>
        </>
      )}

      {!edition && resultat && (
        <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: 'var(--accent-teal)', lineHeight: 1.5 }}>{resultat}</p>
      )}
      {!edition && erreur && <MessageErreur>{erreur}</MessageErreur>}
    </div>
  )
}
