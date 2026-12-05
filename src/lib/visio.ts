/* Extension `.js` à l'import : ce module est désormais partagé avec les fonctions serveur
   (api/_lib/google.ts), compilées en `module: nodenext` par tsconfig.api.json — même convention
   que contrats.ts et templatesEmail.ts. */
import type { Database } from '../types/database.types.js'

type VideoSession = Database['public']['Tables']['video_sessions']['Row']

/* Interface unique de visioconférence, appelée partout où un lien « Rejoindre » est affiché.
   Trois fournisseurs coexistent en base :

   - `google_meet` : cours INDIVIDUEL et DUO, et réunions de l'administration (appel diagnostic,
     rendez-vous, événement d'agenda). C'est la règle d'or du client. `room_ref` contient le lien
     complet.
   - `jitsi` : cours COLLECTIF et test oral collectif — le lien s'ouvre sans aucun compte. Sert
     aussi de repli à tout ce que Google refuse de créer : une salle Jitsi est tirée au sort ici
     même, elle ne demande rien à Google. `room_ref` contient le lien complet.
   - `stub` : aucune visio réelle n'a pu être créée. Plus jamais écrit depuis le 2026-12-04 — le
     repli pose désormais une vraie salle — mais des séances passées le portent encore, et
     `estLienReel()` les reconnaît comme dépourvues de lien.

   LE CHOIX DU FOURNISSEUR NE SE FAIT PAS ICI, mais côté serveur : voir `FournisseurVisio` dans
   api/_lib/google.ts, qui porte la règle, ses deux exceptions et son histoire. */

/* Instance Jitsi utilisée pour les cours. CE N'EST PAS `meet.jit.si` : l'instance officielle exige
   depuis 2024 qu'un modérateur AUTHENTIFIÉ (compte 8x8/Google) arrive en premier, sinon tout le
   monde reste en salle d'attente — « La conférence n'a pas encore commencé car aucun modérateur
   n'est encore arrivé ». Cela reintroduisait exactement le probleme qu'on fuyait : un compte
   obligatoire. Verifie le 2026-10-07 sur 8 instances : `meet.jit.si` et `8x8.vc` bloquent,
   `meet.ffmuc.net` (Freifunk München e.V.) laisse entrer librement et donne le role de moderateur
   au premier arrive — donc a HOC, qui ouvre toujours la salle.

   Si cette instance venait a fermer ou a changer de politique, la variable d'environnement
   `VISIO_DOMAINE` permet d'en designer une autre sans toucher au code (voir api/_lib/google.ts),
   et la route de bascule regenere les liens existants. */
export const DOMAINE_JITSI = 'https://meet.ffmuc.net'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'
const LONGUEUR_SALLE = 24

/* Le nom de salle EST le secret : sur l'instance publique Jitsi, quiconque connaît l'URL entre.
   D'où un identifiant tiré au sort, et non un nom lisible du type « hoc-cours-anglais-mardi » qui
   se devinerait. 24 lettres parmi 26 font environ 112 bits d'imprévisibilité — du même ordre qu'un
   UUID, et bien au-delà du code à 10 caractères sur lequel reposait un lien Meet.

   Que des lettres, aucun chiffre : Jitsi affiche le nom de la salle en gros sur son écran
   d'accueil, en le découpant à chaque passage lettre/chiffre. Un UUID y donnait
   « Hoc 1 A 9 B 3822 5 A 91 4489 », illisible ; des lettres seules restent un mot unique. */
export function creerLienJitsi(domaine: string = DOMAINE_JITSI): string {
  const octets = new Uint8Array(LONGUEUR_SALLE * 2)
  crypto.getRandomValues(octets)
  let salle = ''
  for (const octet of octets) {
    // 234 = 9 × 26 : au-delà, l'octet est écarté plutôt que replié par un modulo, qui rendrait
    // les premières lettres de l'alphabet plus probables que les dernières.
    if (octet >= 234) continue
    salle += ALPHABET[octet % 26]
    if (salle.length === LONGUEUR_SALLE) break
  }
  // Réserve épuisée (improbable : il faudrait que plus de la moitié des 48 octets soient écartés).
  while (salle.length < LONGUEUR_SALLE) salle += ALPHABET[Math.floor(Math.random() * 26)]
  return `${domaine.replace(/\/+$/, '')}/hoc${salle}`
}

export function getJoinUrl(videoSession: Pick<VideoSession, 'room_ref' | 'provider'>): string {
  if ((videoSession.provider === 'jitsi' || videoSession.provider === 'google_meet') && videoSession.room_ref) {
    return videoSession.room_ref
  }
  return `https://meet.hari-online-club.example/salle/${videoSession.room_ref}`
}

export function estLienReel(videoSession: Pick<VideoSession, 'room_ref' | 'provider'>): boolean {
  return (videoSession.provider === 'jitsi' || videoSession.provider === 'google_meet') && Boolean(videoSession.room_ref)
}

export function getRecordingUrl(videoSession: Pick<VideoSession, 'enregistrement_url'>): string | null {
  return videoSession.enregistrement_url
}

/* Nom affichable d'un fournisseur de visio — demande client du 2026-10-11 : « mets le bouton
   Google Meet ou Jitsi selon le cas, précise si c'est Google Meet ou Jitsi ». Les pop-up
   d'événement se contentaient jusqu'ici d'un « Rejoindre » générique, qui ne disait pas lequel des
   deux services allait s'ouvrir. */
export function libelleFournisseur(fournisseur: 'jitsi' | 'google_meet'): string {
  return fournisseur === 'google_meet' ? 'Google Meet' : 'Jitsi'
}

/* Devine le fournisseur à partir d'un lien brut — nécessaire pour un événement lu depuis l'agenda
   Google (FicheEvenementGoogle.tsx), où seule l'URL est connue, jamais un `provider` structuré
   comme sur `video_sessions.provider`. Seuls ces deux fournisseurs existent dans l'application
   (voir FournisseurVisio côté serveur, api/_lib/google.ts) : tout ce qui n'est pas Meet est donc
   forcément Jitsi, plutôt qu'une détection fragile sur un domaine Jitsi précis qui casserait au
   prochain changement de `VISIO_DOMAINE`. */
export function fournisseurDepuisLien(lien: string): 'jitsi' | 'google_meet' {
  return lien.startsWith('https://meet.google.com/') ? 'google_meet' : 'jitsi'
}

/* Sigle de l'établissement, et non son nom complet, en tête du titre d'un événement d'agenda —
   demande client du 2026-11-04, capture à l'appui. Dans Google Agenda, une séance d'une heure
   n'offre qu'une ligne de titre : « Hari Online Club · Cours · <élève> · <professeur> » la
   remplissait entièrement et se faisait tronquer après « Hari Online Club ». Toutes les séances
   de la semaine se ressemblaient donc, sans qu'on voie ni l'élève ni le type de cours. */
export const SIGLE_ETABLISSEMENT = 'HOC'

/* Prénom suivi de l'initiale du nom : « Aina N. ». Le client a d'abord demandé le prénom seul
   (2026-11-04), puis l'initiale le même jour, après que je lui aie signalé que deux de ses élèves
   s'appellent Aina — NOELIARIVELO et SAHY, tous deux chez la même formatrice : leurs deux cours
   auraient porté exactement le même titre dans son agenda.

   Un élève sans nom de famille enregistré garde son prénom seul, sans initiale ni point
   orphelin. */
export function nomCourtEleve(eleve: { prenom?: string | null; nom?: string | null }): string {
  const prenom = (eleve.prenom ?? '').trim()
  const nom = (eleve.nom ?? '').trim()
  if (!prenom) return nom
  /* `[...nom][0]` et non `nom[0]` : découper une chaîne par index renvoie une demi-paire de
     substitution sur un nom commençant par un caractère hors du plan multilingue de base, et
     l'initiale s'afficherait en losange noir. */
  const initiale = nom ? [...nom][0]?.toLocaleUpperCase('fr-FR') : ''
  return initiale ? `${prenom} ${initiale}.` : prenom
}

/* Titre d'un cours dans l'agenda Google, au format fixé par le client :
     — individuel (et duo) : « HOC - Sitrakiniaina M. » ;
     — collectif           : « HOC - Cours co Intermediate ».
   L'heure n'est PAS dans le titre : Google Agenda l'affiche déjà sur la ligne suivante, sous
   le titre de l'événement — c'est la « (à la ligne) l'heure du cours » de la demande.

   Même titre dans l'agenda du PROFESSEUR et dans celui de l'ADMINISTRATION : les deux regardent
   le même événement Google, selon que la réunion est hébergée par le compte du professeur (0107)
   ou par celui de l'établissement. Il n'y a donc qu'un format, jamais deux à tenir d'accord. */
export function titreEvenementCours(params: {
  estCollectif: boolean
  /* Les élèves de la séance. Deux pour un binôme DUO, qui suit la même séance (0054) — le client
     n'a décrit que l'individuel, et deux noms sont la lecture naturelle de « nom de l'apprenant »
     quand ils sont deux. */
  eleves?: { prenom?: string | null; nom?: string | null }[]
  /* Libellé déjà résolu de la classe (« Intermediate »), jamais la valeur d'enum. */
  niveauClasse?: string | null
}): string {
  if (params.estCollectif) {
    const niveau = params.niveauClasse?.trim()
    return `${SIGLE_ETABLISSEMENT} - Cours co${niveau ? ` ${niveau}` : ''}`
  }
  const noms = (params.eleves ?? []).map(nomCourtEleve).filter(Boolean)
  /* Aucun inscrit résolu (séance vide, profil supprimé) : mieux vaut un titre générique qu'un
     « HOC - » qui laisserait croire à un bug d'affichage. */
  if (noms.length === 0) return `${SIGLE_ETABLISSEMENT} - Cours`
  return `${SIGLE_ETABLISSEMENT} - ${noms.join(' & ')}`
}
