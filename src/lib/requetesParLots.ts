/* Filtre `.in(colonne, ids)` découpé en lots — revue de performance du 2026-10-20.

   PostgREST reçoit un `.in()` dans l'URL de la requête : 36 caractères par UUID, plus le
   séparateur. Au-delà de quelques centaines d'identifiants, l'URL dépasse ce que la passerelle
   accepte et la requête échoue en bloc — et comme la plupart des hooks lisent `data ?? []`, l'échec
   ne se voit pas : la liste revient vide, et l'écran affiche « aucun compte rendu » ou « aucun
   cours planifié » à tort. Les listes qui couvrent TOUT l'établissement (comptes rendus, séances à
   venir de tous les élèves) grossissent à chaque séance ; 285 séances existaient déjà le jour de ce
   correctif.

   Les lots partent en parallèle et leurs lignes sont concaténées : l'ordre global n'est donc pas
   garanti, ce qui convient aux appelants actuels (ils indexent le résultat dans une Map). */
export const TAILLE_LOT_IN = 100

export async function selectionParLots<T>(
  ids: readonly string[],
  requete: (lot: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  taille: number = TAILLE_LOT_IN,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const uniques = [...new Set(ids)]
  if (uniques.length === 0) return { data: [], error: null }
  const lots: string[][] = []
  for (let i = 0; i < uniques.length; i += taille) lots.push(uniques.slice(i, i + taille))
  const reponses = await Promise.all(lots.map((lot) => requete(lot)))
  const erreur = reponses.find((r) => r.error)?.error ?? null
  return { data: reponses.flatMap((r) => r.data ?? []), error: erreur }
}

/* PostgREST ne rend JAMAIS plus de 1000 lignes à la fois, et ne le dit pas — signalé par le
   client le 2026-12-04 : la professeure Patricia voyait les quatre élèves de son cours de 10h,
   l'admin lisait « Aucun élève inscrit » sur la même séance.

   Mesuré le jour même en production : `sessions` comptait 1337 lignes, `session_enrollments`
   1739, `video_sessions` 1332 — et chacune de ces requêtes en ramenait 1000. D'où TROIS défauts
   d'un coup sur l'écran « Séances & visio » :
     — 337 séances purement invisibles à l'administration (le total affiché, « 1000 », était le
       plafond lui-même, pas un décompte) ;
     — 739 inscriptions perdues : les séances dont les inscriptions tombaient hors des 1000
       premières lignes paraissaient n'avoir aucun élève ;
     — 332 liens de visioconférence manquants.
   Rien n'échoue, rien ne s'affiche en rouge : la liste revient simplement tronquée, et seule une
   comparaison entre deux écrans la trahit.

   D'où cette lecture page par page, jusqu'à ce qu'une page revienne incomplète.

   L'ORDRE EST OBLIGATOIRE côté appelant, et doit être total (une colonne unique, `id` à défaut
   d'autre chose) : sans `order`, Postgres est libre de rendre les lignes dans un ordre différent
   d'une page à l'autre, et la pagination sauterait alors des lignes tout en en doublant
   d'autres — un défaut bien pire que celui qu'on corrige, parce qu'il serait intermittent. */
export const TAILLE_PAGE = 1000

export async function lireToutesLesLignes<T>(
  requete: (debut: number, fin: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  taille: number = TAILLE_PAGE,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const lignes: T[] = []
  for (let page = 0; ; page++) {
    const debut = page * taille
    const { data, error } = await requete(debut, debut + taille - 1)
    if (error) return { data: lignes, error }
    const recues = data ?? []
    lignes.push(...recues)
    /* Une page incomplète est la dernière. Une page pleine en demande une de plus, même si elle
       se révèle vide ensuite : c'est le seul moyen sûr de savoir qu'on a tout lu. */
    if (recues.length < taille) return { data: lignes, error: null }
    /* Garde-fou : 100 pages, soit 100 000 lignes. Au-delà, c'est qu'une requête ne converge pas
       (ordre instable, données qui changent sous la pagination) — mieux vaut rendre ce qu'on a
       que boucler indéfiniment dans le navigateur de quelqu'un. */
    if (page >= 99) return { data: lignes, error: null }
  }
}
