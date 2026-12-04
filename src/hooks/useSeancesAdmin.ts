import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database.types'
import { useCacheRequete } from './useCacheRequete'
import { inscriptionsVisibles } from '../lib/seances'
import { lireToutesLesLignes } from '../lib/requetesParLots'
import { chargerProfilsEtablissement } from '../lib/profilsEtablissement'

type Session = Database['public']['Tables']['sessions']['Row']
type SessionEnrollment = Database['public']['Tables']['session_enrollments']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']
type VideoSession = Database['public']['Tables']['video_sessions']['Row']

export interface SeanceAdmin {
  session: Session
  professeur: Profile | null
  inscriptions: (SessionEnrollment & { etudiant: Profile | null })[]
  video: VideoSession | null
}

/* Assemblage commun aux deux chargements ci-dessous : même agrégation côté client que
   useCalendrierProfesseur.ts (pas de jointure SQL, pattern déjà établi dans ce projet), sans
   filtre teacher_id — la policy RLS `sessions_admin_all` s'en charge.

   Les profils SUPPRIMÉS sont écartés ici et non dans la requête : `chargerProfilsEtablissement`
   les inclut volontairement (il sert aussi des écrans qui doivent encore nommer le professeur
   d'une séance passée), c'est donc à chaque appelant de trancher. Pour cet écran, un professeur
   supprimé disparaît de son propre nom et la séance reste visible — demande client du
   2026-09-23 — tandis qu'une séance dont TOUS les inscrits ont été supprimés disparaît
   entièrement (`inscriptionsVisibles`). */
function assembler(
  sessions: Session[],
  enrollments: SessionEnrollment[],
  videos: VideoSession[],
  profils: Profile[],
): SeanceAdmin[] {
  const profParId = new Map(profils.filter((p) => p.status !== 'suspended').map((p) => [p.id, p]))
  const videoParSession = new Map(videos.map((v) => [v.session_id, v]))

  /* Inscriptions regroupées par séance EN UNE PASSE, au lieu d'un `.filter()` relancé sur les
     1806 inscriptions pour chacune des 1351 séances — deux millions et demi de comparaisons
     faites dans le navigateur à chaque chargement, pour un résultat identique. */
  const inscriptionsParSession = new Map<string, SessionEnrollment[]>()
  for (const inscription of enrollments) {
    const liste = inscriptionsParSession.get(inscription.session_id)
    if (liste) liste.push(inscription)
    else inscriptionsParSession.set(inscription.session_id, [inscription])
  }

  return sessions.flatMap((session): SeanceAdmin[] => {
    const inscriptions = (inscriptionsParSession.get(session.id) ?? []).map((e) => ({
      ...e,
      etudiant: profParId.get(e.student_id) ?? null,
    }))
    const visibles = inscriptionsVisibles(inscriptions)
    if (!visibles) return []
    return [
      {
        session,
        professeur: profParId.get(session.teacher_id) ?? null,
        inscriptions: visibles,
        video: videoParSession.get(session.id) ?? null,
      },
    ]
  })
}

/* EN DEUX TEMPS — correctif de latence du 2026-12-04, signalé par le client : « je remarque des
   temps de latence au niveau du chargement des pages ».

   Mesuré en production depuis Madagascar : cet écran mettait 7,4 s à s'afficher, contre 1,5 s
   pour les autres. Il rapatriait l'INTÉGRALITÉ de l'historique — 1351 séances, 1806 inscriptions,
   1348 visioconférences, soit 2,1 Mo compressés en six requêtes — pour afficher une semaine d'une
   trentaine de séances. Le goulot est le DÉBIT, pas le nombre d'allers-retours : lancer ces
   requêtes en parallèle a été essayé et mesuré PIRE (8,5 s), les transferts se gênant l'un
   l'autre. C'est donc le volume qu'il fallait réduire.

   1. La fenêtre affichée d'abord (une centaine de séances) : l'écran est utilisable en une
      seconde.
   2. Le reste ensuite, en arrière-plan et seulement une fois la première arrivée — lancées
      ensemble, elles se disputeraient la même bande passante et l'écran attendrait de nouveau la
      plus lente. Il alimente la « Vue globale » et les compteurs, qui ne peuvent pas se déduire
      d'un `count` SQL : les séances dont tous les inscrits ont été supprimés n'y figurent pas
      (voir `inscriptionsVisibles`), et un chiffre annoncé doit être celui que le client voit.

   Le cache de `useCacheRequete` garde chaque fenêtre déjà visitée, et la clé `seances-admin` du
   chargement complet est inchangée. */
/* Un seul jour de marge de part et d'autre. Elle ne sert qu'à rattraper une séance qui déborde
   sur le bord de la grille (fuseau, séance de fin de soirée) : changer de semaine change de toute
   façon la clé de cache et relance une requête, une marge plus large ne fait donc qu'alourdir
   chaque chargement sans éviter le suivant. Mesuré : 105 séances pour la semaine seule contre 330
   avec sept jours de marge, soit 160 Ko au lieu de 494. */
const MARGE_FENETRE_MS = 24 * 60 * 60 * 1000

export function useSeancesAdmin(fenetre?: { debut: Date; fin: Date }) {
  const borneDebut = fenetre ? new Date(fenetre.debut.getTime() - MARGE_FENETRE_MS).toISOString() : null
  const borneFin = fenetre ? new Date(fenetre.fin.getTime() + MARGE_FENETRE_MS).toISOString() : null

  const proche = useCacheRequete(
    borneDebut && borneFin ? `seances-admin-fenetre-${borneDebut}` : null,
    async () => {
      /* UNE SEULE requête, inscriptions et visios jointes par la base. Filtrer ces deux tables
         sur la liste des identifiants de séances marchait, mais demandait un lot par centaine
         d'identifiants (voir selectionParLots) : cinq à sept requêtes partant ensemble, qui se
         disputaient la bande passante et retombaient à 2 s chacune. Mesuré sur la même fenêtre :
         1,3 s en une requête jointe, contre 4,4 s en lots. */
      const [{ data, error }, profils] = await Promise.all([
        supabase
          .from('sessions')
          .select('*, session_enrollments(*), video_sessions(*)')
          .gte('debut', borneDebut as string)
          .lt('debut', borneFin as string)
          .order('debut', { ascending: false }),
        chargerProfilsEtablissement(),
      ])
      if (error) throw new Error(error.message)

      const lignes = data ?? []
      const sessions = lignes.map(({ session_enrollments: _i, video_sessions: _v, ...session }) => session)
      const enrollments = lignes.flatMap((l) => l.session_enrollments)
      /* Une séance a au plus une visio (`session_id` est unique, 0013) : la jointure rend donc
         un objet ou rien, pas une liste. */
      const videos = lignes.flatMap((l) => (l.video_sessions ? [l.video_sessions] : []))
      return assembler(sessions, enrollments, videos, profils)
    },
  )

  /* Sans fenêtre demandée, le chargement complet part tout de suite : c'est le comportement
     d'origine, que gardent les appelants qui veulent tout. */
  const complet = useCacheRequete(!fenetre || proche.valeur ? 'seances-admin' : null, async () => {
    /* LUES PAGE PAR PAGE, parce que PostgREST s'arrête à 1000 lignes sans le dire (voir
       lireToutesLesLignes) : le 2026-12-04, cet écran annonçait « 1000 séances » — le plafond, pas
       le total, qui était de 1337 — et affichait « Aucun élève inscrit » sur des séances dont la
       professeure voyait bien les quatre élèves depuis son propre agenda. L'ordre passé à chaque
       requête est total : il est ce qui rend la pagination fiable. */
    const [{ data: sessions, error: sessionsError }, { data: enrollments }, { data: videos }, profils] =
      await Promise.all([
        lireToutesLesLignes((debut, fin) =>
          supabase.from('sessions').select('*').order('debut', { ascending: false }).order('id').range(debut, fin),
        ),
        lireToutesLesLignes((debut, fin) =>
          supabase.from('session_enrollments').select('*').order('id').range(debut, fin),
        ),
        lireToutesLesLignes((debut, fin) => supabase.from('video_sessions').select('*').order('id').range(debut, fin)),
        chargerProfilsEtablissement(),
      ])
    if (sessionsError) throw new Error(sessionsError.message)
    return assembler(sessions ?? [], enrollments, videos, profils)
  })

  const seances = complet.valeur ?? proche.valeur ?? []
  return {
    seances,
    /* On n'attend QUE la première phase : c'est elle qui rend l'écran utilisable. */
    loading: complet.valeur ? false : fenetre ? proche.loading : complet.loading,
    /* Vrai tant que l'historique entier n'est pas là : la « Vue globale » et les compteurs
       portant sur l'ensemble doivent l'attendre plutôt que d'annoncer un chiffre partiel. */
    chargementComplet: !complet.valeur,
    erreur: proche.erreur ?? complet.erreur,
    recharger: () => {
      proche.recharger()
      complet.recharger()
    },
  }
}
