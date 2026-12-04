import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database.types'

type SessionReport = Database['public']['Tables']['session_reports']['Row']
type SessionEnrollment = Database['public']['Tables']['session_enrollments']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export interface DetailSeance {
  compteRendu: SessionReport | null
  /* Les inscrits de CETTE séance, relus ici plutôt que reçus de l'appelant — signalé par le
     client le 2026-12-04, capture à l'appui : la professeure Patricia voyait les quatre élèves de
     son cours de 10h quand l'administration lisait « Aucun élève inscrit » sur la même séance.
     L'écran admin chargeait toutes les inscriptions de l'établissement d'un bloc et les triait en
     mémoire ; PostgREST s'arrêtant à 1000 lignes sur 1739, celles des séances récentes tombaient
     hors du lot (voir lireToutesLesLignes, corrigé par ailleurs). Une fiche qui lit SA séance ne
     peut pas se tromper de cette façon, quelle que soit la taille de la base. */
  inscriptions: (SessionEnrollment & { etudiant: Profile | null })[]
}

/* Compte rendu d'UNE séance, chargé à l'ouverture de sa fiche. Volontairement hors du cache
   partagé (useCacheRequete) : cette table n'est lue que pour la séance qu'on vient de cliquer, et
   la garder en cache par identifiant remplirait la mémoire d'entrées jamais relues. Ce que la RLS
   laisse voir dépend de qui regarde (0033) — un professeur ne verra que ses propres séances, sans
   filtre supplémentaire ici.

   Les enquêtes de satisfaction ont quitté ce hook le 2026-10-19 : elles ne portent plus sur une
   séance mais sur deux jalons du parcours (demande client 8, voir useJalonsParcours). */
export function useDetailSeance(sessionId: string | null) {
  const [detail, setDetail] = useState<DetailSeance | null>(null)
  const [loading, setLoading] = useState(false)

  const charger = useCallback(async () => {
    if (!sessionId) {
      setDetail(null)
      return
    }
    setLoading(true)
    const [{ data: rapport }, { data: inscriptions }] = await Promise.all([
      supabase.from('session_reports').select('*').eq('session_id', sessionId).maybeSingle(),
      supabase.from('session_enrollments').select('*').eq('session_id', sessionId),
    ])
    /* Les profils en une requête, sur les seuls inscrits : un élève supprimé (soft-delete) garde
       son inscription, mais n'a plus à figurer à l'émargement — même garde qu'ailleurs. */
    const ids = [...new Set((inscriptions ?? []).map((i) => i.student_id))]
    const { data: profils } = ids.length
      ? await supabase.from('profiles').select('*').in('id', ids).neq('status', 'suspended')
      : { data: [] as Profile[] }
    const profilParId = new Map((profils ?? []).map((p) => [p.id, p]))
    setDetail({
      compteRendu: rapport ?? null,
      inscriptions: (inscriptions ?? [])
        .map((i) => ({ ...i, etudiant: profilParId.get(i.student_id) ?? null }))
        .filter((i) => i.etudiant !== null),
    })
    setLoading(false)
  }, [sessionId])

  useEffect(() => {
    charger()
  }, [charger])

  return { detail, loading, recharger: charger }
}
