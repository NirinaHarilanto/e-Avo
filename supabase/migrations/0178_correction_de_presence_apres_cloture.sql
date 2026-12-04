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
-- Le nom de la contrainte est retrouvé par son CONTENU et non supposé : 0048 l'a laissée nommer
-- par défaut à Postgres, 0085 l'a recréée sous un nom explicite, et les deux bases peuvent donc
-- porter l'une ou l'autre. C'est le même `do $$` que 0085, pour la même raison.
begin;

do $$
declare
  v_nom_contrainte text;
begin
  select conname into v_nom_contrainte
  from pg_constraint
  where conrelid = 'public.session_modifications'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%type_modification%';
  if v_nom_contrainte is not null then
    execute format('alter table public.session_modifications drop constraint %I', v_nom_contrainte);
  end if;
end $$;

alter table public.session_modifications
  add constraint session_modifications_type_modification_check
  check (type_modification in ('reprogrammee', 'annulee', 'reportee', 'absence_comptabilisee', 'presence_corrigee'));

comment on column public.session_modifications.type_modification is
  'Nature du mouvement : reprogrammee/annulee (0048), reportee/absence_comptabilisee (0085), '
  'presence_corrigee (0178 — émargement repris après la clôture, voir '
  'api/professeur/corriger-presence.ts). Le justificatif porte le détail de ce qui a changé.';

commit;
