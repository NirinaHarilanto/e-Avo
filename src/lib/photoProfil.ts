import { supabase } from './supabaseClient'

/* URL publique de la photo d'un profil.

   Le bucket `photos-profil` est public (0128), contrairement à `signatures` ou `tampons` : la
   photo accompagne le témoignage sur la vitrine, lue par un visiteur anonyme qui n'a aucun jeton
   pour demander une URL signée. Pas d'appel réseau ici, c'est une simple construction d'URL —
   elle peut donc être appelée pendant un rendu, autant de fois qu'il y a d'avatars à l'écran.

   Sorti de `PanneauPhotoProfil.tsx` le 2026-12-04, quand la photo a cessé d'être une affaire du
   seul écran qui la dépose : depuis la demande client du même jour, elle remplace les initiales
   partout où une personne est représentée par une pastille ronde. */
export function urlPhotoProfil(photoPath: string | null | undefined): string | null {
  if (!photoPath) return null
  return supabase.storage.from('photos-profil').getPublicUrl(photoPath).data.publicUrl
}
