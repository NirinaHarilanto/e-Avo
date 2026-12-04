-- Corriger la présence d'un élève APRÈS la clôture de sa séance — demande client du 2026-12-04 :
-- « il faudrait que sur le pop-up, les étudiants concernés par la séance soient visibles et leur
-- présence soit modifiable par le professeur concerné et l'admin même si la séance est clôturée.
-- Si la modification survient après la clôture, il faudrait que les modifications soient prises
-- en compte dans toute l'application HOC, dans les espaces personnels professeurs et étudiants. »
--
-- CE QUI EXISTAIT. L'émargement se saisit une seule fois, à la clôture
-- (api/professeur/cloturer-seance.ts), et ne se relisait plus qu'en lecture seule
-- (CarteSeance.tsx : « jamais modifiable depuis ici »). Une erreur de pointage — une case cochée
-- trop vite sur une classe de sept élèves — restait donc définitive, alors qu'elle décide de deux
-- choses bien visibles : l'assiduité affichée sur la fiche de l'élève, et, hors cours collectif,
-- le débit d'une heure sur son forfait.
--
-- CETTE MIGRATION N'OUVRE QU'UNE LIGNE D'HISTORIQUE. Tout le reste est du code. La table
-- `session_modifications` (0048, étendue par 0085) garde déjà les reprogrammations, annulations,
-- reports et absences comptabilisées d'une séance : une correction d'émargement y a sa place,
-- pour la même raison que les autres — savoir QUI a changé quoi, et quand. Sans cette valeur, la
-- contrainte posée par 0085 refuserait l'insertion, et la correction partirait sans trace.
--
-- AUCUN BLOC `do $$` ICI, CONTRAIREMENT À 0085 : une première version en reprenait le `do $$`,
-- que l'éditeur SQL de Supabase a refusé le 2026-12-04 — « relation "v_nom_contrainte" does not
-- exist », le corps du bloc ayant été exécuté comme du SQL ordinaire au lieu de PL/pgSQL. 0085 en
-- avait besoin parce que 0048 avait laissé Postgres nommer la contrainte lui-même, et que son nom
-- n'était donc pas garanti. Ce doute n'existe plus : 0085 l'a recréée sous un nom EXPLICITE, et
-- 0085 est appliquée en production (les valeurs `reportee` et `absence_comptabilisee` y sont
-- acceptées depuis). Deux `alter table` en SQL ordinaire suffisent, et rien ne peut s'y
-- mal-interpréter.

alter table public.session_modifications
  drop constraint if exists session_modifications_type_modification_check;

alter table public.session_modifications
  add constraint session_modifications_type_modification_check
  check (type_modification in ('reprogrammee', 'annulee', 'reportee', 'absence_comptabilisee', 'presence_corrigee'));

comment on column public.session_modifications.type_modification is
  'Nature du mouvement : reprogrammee/annulee (0048), reportee/absence_comptabilisee (0085), '
  'presence_corrigee (0178 — émargement repris après la clôture, voir '
  'api/professeur/corriger-presence.ts). Le justificatif porte le détail de ce qui a changé.';

-- VÉRIFICATION, à lire dans le panneau de résultats. Le `drop ... if exists` ne proteste pas s'il
-- ne trouve rien : si la contrainte portait un autre nom, elle survivrait À CÔTÉ de la nouvelle et
-- continuerait de refuser `presence_corrigee`, sans le moindre message. Cette requête doit rendre
-- EXACTEMENT UNE ligne, et sa définition doit contenir `presence_corrigee`. Deux lignes, ou une
-- seule sans ce mot : la correction d'émargement partirait sans trace, il faut le signaler.
select conname as contrainte, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.session_modifications'::regclass
  and contype = 'c'
  and pg_get_constraintdef(oid) ilike '%type_modification%';
