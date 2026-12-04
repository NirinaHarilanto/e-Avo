import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database.types'
import { chargerProfilsEtablissement } from '../lib/profilsEtablissement'
import { useCacheRequete } from './useCacheRequete'

type JalonLigne = Database['public']['Tables']['jalons_parcours']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export interface AvisSurProfesseur {
  jalon: JalonLigne
  /* L'élève qui a été sollicité. Null si son compte a disparu depuis — l'avis, lui, reste. */
  eleve: Profile | null
}

export interface AvisProfesseur {
  /* Avis réellement donnés, du plus récent au plus ancien. */
  repondus: AvisSurProfesseur[]
  /* Enquêtes envoyées dont la réponse se fait attendre : sans elles, l'administration renverrait
     une enquête à quelqu'un qui en a déjà une ouverte. */
  enAttente: AvisSurProfesseur[]
}

const VIDE: AvisProfesseur = { repondus: [], enAttente: [] }

/* Le DÉTAIL des avis portant sur un professeur, derrière le disque de `KpiSatisfaction` — demande
   client du 2026-12-04 : « un bouton [...] qui permet à l'admin de voir les résultats d'enquête de
   satisfaction dans un pop-up ».
 *
 * Le disque ne dit que la répartition des notes. Ce qui manquait est tout le reste : QUI a
 * répondu, QUAND, et surtout le commentaire — c'est lui qui explique une note, et il n'était
 * visible nulle part.
 *
 * `teacher_id` est figé sur le jalon au moment où il est posé (0130) : un professeur ne reçoit
 * donc jamais les avis portant sur son prédécesseur. La RLS décide du reste — l'admin voit tout
 * l'établissement, le professeur ses propres élèves. */
export function useAvisProfesseur(teacherId: string | undefined) {
  const { valeur, loading, erreur, recharger } = useCacheRequete(
    teacherId && `avis-professeur-${teacherId}`,
    async (): Promise<AvisProfesseur> => {
      const [profils, { data, error }] = await Promise.all([
        chargerProfilsEtablissement(),
        supabase
          .from('jalons_parcours')
          .select('*')
          .eq('teacher_id', teacherId as string)
          .order('declenche_le', { ascending: false }),
      ])
      if (error) throw new Error(error.message)

      const parId = new Map(profils.map((p) => [p.id, p]))
      const toutes = (data ?? []).map((jalon) => ({ jalon, eleve: parId.get(jalon.student_id) ?? null }))

      return {
        /* Triés sur la date de RÉPONSE, pas de déclenchement : une enquête posée en octobre et
           remplie hier est l'avis le plus frais qu'on ait. */
        repondus: toutes
          .filter((a) => a.jalon.repondu_le !== null)
          .sort((a, b) => (b.jalon.repondu_le ?? '').localeCompare(a.jalon.repondu_le ?? '')),
        enAttente: toutes.filter((a) => a.jalon.repondu_le === null),
      }
    },
  )

  return { avis: valeur ?? VIDE, loading, erreur, recharger }
}
