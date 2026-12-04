import { urlPhotoProfil } from '../../lib/photoProfil'

export interface PersonneAvatar {
  prenom?: string | null
  nom?: string | null
  /* OBLIGATOIRE, et non optionnel : c'est le compilateur qui garantit alors qu'aucun appelant ne
     passe un objet dont la requête a oublié `photo_path`. Rendu facultatif, une pastille
     afficherait silencieusement les initiales d'une personne qui a pourtant déposé sa photo — le
     genre de défaut qui ne se voit qu'en production, et seulement par celui qui l'a déposée. */
  photo_path: string | null
}

export function initialesDe(personne: Pick<PersonneAvatar, 'prenom' | 'nom'> | null | undefined): string {
  return `${(personne?.prenom?.[0] ?? '').toUpperCase()}${(personne?.nom?.[0] ?? '').toUpperCase()}`
}

/**
 * CONTENU d'une pastille d'identité : la photo de la personne, ou ses initiales à défaut —
 * demande client du 2026-12-04 : « les petits logos des initiaux des personnes seront remplacés
 * par leurs photos de profils ».
 *
 * Volontairement le CONTENU et non la pastille entière. Ces pastilles existaient déjà à une
 * quinzaine d'endroits, chacune avec sa taille (24, 26, 28, 32, 52 px), sa couleur de fond et sa
 * place dans la mise en page. Remplacer chaque pastille par un composant unique aurait signifié
 * réinventer ces quinze réglages et prendre le risque d'en déplacer un ; ici, le cadre ne bouge
 * pas d'un pixel et seul ce qu'il contient change.
 *
 * `borderRadius: 'inherit'` : l'image épouse l'arrondi du cadre qui la porte, qu'il soit à 50 %
 * ou à 999 px, sans que ce composant ait à le connaître. `overflow: hidden` n'est donc pas requis
 * côté appelant.
 *
 * `alt` vide et `aria-hidden` : le nom de la personne est toujours écrit juste à côté dans
 * l'application — une image qui le répéterait ferait dire deux fois la même chose à un lecteur
 * d'écran.
 */
export function PhotoOuInitiales({
  personne,
  /* Repli quand la personne est inconnue (profil supprimé, place encore vide). */
  defaut = '?',
}: {
  personne: PersonneAvatar | null | undefined
  defaut?: string
}) {
  const url = urlPhotoProfil(personne?.photo_path)
  if (!url) {
    return <>{initialesDe(personne) || defaut}</>
  }
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit', display: 'block' }}
    />
  )
}
