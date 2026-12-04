import type { ReactNode } from 'react'
import type { Database } from '../../types/database.types'
import { useDetailSeance } from '../../hooks/useDetailSeance'
import { libelleTypeSeance, nomEleveInscrit } from '../../lib/seances'
import { formaterMinutes } from '../../lib/heures'
import { estLienReel, getJoinUrl } from '../../lib/visio'
import { Modale } from '../ui/Modale'
import { LigneInfo } from '../ui/Champ'
import { EtatChargement } from '../ui/Etats'
import { BadgeStatutSeance } from './BadgeStatutSeance'
import { CompteRenduAffichage } from './CompteRenduAffichage'
import { BoutonRejoindreVisio } from './BoutonRejoindreVisio'
import { SectionRepliable } from './SectionRepliable'
import { PresenceSeance } from './PresenceSeance'

type Session = Database['public']['Tables']['sessions']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']
type VideoSession = Database['public']['Tables']['video_sessions']['Row']

interface DetailSeanceModaleProps {
  session: Session
  professeur: Profile | null
  eleves: (Profile | null)[]
  video: VideoSession | null
  onFermer: () => void
  /* Actions propres à l'appelant (modifier, annuler, clôturer…) : la fiche décrit la séance,
     elle ne décide pas de ce qu'on a le droit d'en faire. */
  actions?: ReactNode
  /* Appelé quand la fiche a modifié la séance (un émargement corrigé) : l'écran qui l'a ouverte
     doit relire ses propres listes, les heures ayant pu bouger. */
  onModifiee?: () => void
}

/* Intitulés rendus plus visibles dans cette fiche précisément — demande client du 2026-09-23 :
   « les intitulés » de la fenêtre Détail de la séance étaient trop ternes (`var(--muted)`, gris
   estompé) pour être lus confortablement. `var(--accent-blue)` plutôt qu'un simple éclaircissement
   de `--muted` : déjà la teinte utilisée pour le lien de visioconférence juste au-dessus, donc
   cohérente avec le reste de la fiche. */
function Bloc({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      <h4 style={{ margin: 0, fontSize: 11.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'var(--accent-blue)' }}>
        {titre}
      </h4>
      {children}
    </section>
  )
}

/* Fiche complète d'une séance, ouverte au clic sur un créneau de l'agenda — demande client du
   2026-09-23 (point 4) : « professeur, étudiants, compte rendu du cours si la séance est
   terminée, résultat de l'enquête de satisfaction de l'étudiant si disponible ». Partagée par
   l'espace admin et l'espace professeur pour que les deux voient exactement la même chose ; ce
   que chacun a le droit de lire est tranché par la RLS, pas par un filtre d'affichage. */
export function DetailSeanceModale({ session, professeur, eleves, video, onFermer, actions, onModifiee }: DetailSeanceModaleProps) {
  const { detail, loading, recharger } = useDetailSeance(session.id)
  const lienVisio = video ? getJoinUrl(video) : null
  const debut = new Date(session.debut)

  /* Les inscrits lus PAR LA FICHE font foi dès qu'ils arrivent ; la liste reçue de l'appelant ne
     sert qu'à remplir l'instant du chargement. Signalé par le client le 2026-12-04 : la
     professeure Patricia voyait les élèves de sa séance de 10h, l'administration lisait « Aucun
     élève inscrit » sur la même séance. L'écran admin chargeait les inscriptions de tout
     l'établissement d'un bloc, et PostgREST s'arrête à 1000 lignes (1739 en base) : les plus
     récentes manquaient. La cause est corrigée à la source (lireToutesLesLignes), mais une fiche
     qui lit SA séance ne pouvait plus se tromper ainsi, quelle que soit la taille de la base. */
  const inscriptions = detail?.inscriptions ?? null
  const nomsEleves = inscriptions
    ? inscriptions.map((i) => nomEleveInscrit(i.etudiant))
    : eleves.map((e) => nomEleveInscrit(e))
  const inscriptionsType = inscriptions
    ? inscriptions.map((i) => ({ etudiant: i.etudiant }))
    : eleves.map((etudiant) => ({ etudiant }))

  /* Titre « Détail de la séance », et non « Événement de l'agenda de <prénom> » — signalé par le
     client le 2026-10-20, capture à l'appui : ce prénom était celui de la personne CONNECTÉE, pas
     celui de l'agenda consulté. Un admin regardant l'agenda d'un professeur lisait donc
     « Événement de l'agenda de Harinjo » sur une séance de Nirina Stéphane. La fiche nomme déjà
     le professeur et l'élève dans son corps : le titre n'a aucune personne à désigner. */
  return (
    <Modale titre="Détail de la séance" onFermer={onFermer} largeurMax={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="brand-font" style={{ fontSize: 16, color: 'var(--ink)' }}>
            {debut.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            {debut.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <BadgeStatutSeance statut={session.statut} seance={session} />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <LigneInfo accent label="Professeur" valeur={professeur ? `${professeur.prenom} ${professeur.nom}` : 'Non attribué'} />
          <LigneInfo accent label={nomsEleves.length > 1 ? 'Étudiants' : 'Étudiant'} valeur={nomsEleves.join(', ') || 'Aucun élève inscrit'} />
          <LigneInfo accent label="Type" valeur={libelleTypeSeance(session.type, inscriptionsType)} />
          <LigneInfo accent label="Durée" valeur={formaterMinutes(session.duree_minutes)} />
          {/* Quel compte Google héberge la réunion et a donc envoyé les invitations (0107) :
              celui du professeur en règle générale. L'administration ne recevant plus ces
              invitations dans sa boîte, c'est ici qu'elle retrouve l'information. */}
          {video?.organisateur_email && (
            <LigneInfo accent label="Invitations envoyées par" valeur={video.organisateur_email} />
          )}
        </div>

        {video && lienVisio && estLienReel(video) && (video.provider === 'jitsi' || video.provider === 'google_meet') && (
          <BoutonRejoindreVisio lien={lienVisio} fournisseur={video.provider} />
        )}

        {loading && <EtatChargement lignes={2} hauteur={40} />}

        {/* L'émargement, et sa correction après coup — demande client du 2026-12-04 : « il
            faudrait que sur le pop-up, les étudiants concernés par la séance soient visibles et
            leur présence soit modifiable par le professeur concerné et l'admin même si la séance
            est clôturée ». Le même composant sert la carte du professeur, pour que les deux
            écrans posent les mêmes cases et appellent la même route. */}
        {!loading && session.statut === 'terminee' && inscriptions && (
          <PresenceSeance
            session={session}
            inscriptions={inscriptions}
            onChange={() => {
              recharger()
              onModifiee?.()
            }}
          />
        )}

        {/* Repliée par défaut (demande client du 2026-10-13, « c'est à l'utilisateur de le
            déplier manuellement ») uniquement quand il y a quelque chose à déplier — sans
            compte rendu rédigé, un bloc repliable n'aurait aucun intérêt. */}
        {!loading && session.statut === 'terminee' && (
          detail?.compteRendu ? (
            <SectionRepliable titre="Compte rendu du cours" couleur="var(--accent-blue)">
              <CompteRenduAffichage rapport={detail.compteRendu} />
            </SectionRepliable>
          ) : (
            <Bloc titre="Compte rendu du cours">
              <p style={{ fontSize: 12.5, color: 'var(--muted-2)', margin: 0 }}>
                Le professeur n’a pas encore rédigé de compte rendu pour cette séance.
              </p>
            </Bloc>
          )
        )}

        {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
      </div>
    </Modale>
  )
}
