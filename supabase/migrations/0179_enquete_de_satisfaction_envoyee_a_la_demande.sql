-- Enquête de satisfaction envoyée À LA DEMANDE par l'administration — demande client du
-- 2026-12-04 : « dans l'espace admin, pour chaque professeur, rajoute un bouton dans le bloc
-- satisfaction des élèves qui permet à l'admin de voir les résultats d'enquête de satisfaction
-- dans un pop-up. Dans le même pop-up, on devrait pouvoir envoyer une enquête de satisfaction à
-- un ou plusieurs étudiants du professeur. »
--
-- Jusqu'ici une enquête ne naissait QUE d'un seuil franchi (0130) : la moitié du forfait, puis
-- trois heures de la fin. L'administration n'avait aucun moyen d'en demander une — ni pour un
-- professeur qui vient d'arriver, ni après un incident, ni simplement parce qu'elle veut savoir.
--
-- Rien de nouveau côté élève : c'est la MÊME table, donc la même pop-up s'ouvre à sa prochaine
-- connexion (EnqueteParcours.tsx) et la même réponse alimente le disque de satisfaction du
-- professeur. Seule change la raison pour laquelle on la lui demande.

-- ───────────────────────── 1. Un troisième motif de déclenchement ─────────────────────────

alter table public.jalons_parcours
  drop constraint if exists jalons_parcours_jalon_check;

alter table public.jalons_parcours
  add constraint jalons_parcours_jalon_check
  check (jalon in ('mi_parcours', 'fin_parcours', 'ponctuel'));

comment on column public.jalons_parcours.jalon is
  'mi_parcours / fin_parcours : posés automatiquement à la clôture d''une séance quand un seuil du forfait est franchi (0130). ponctuel : demandé par l''administration depuis la fiche du professeur (0179).';

-- ───────────────────── 2. Qui l'a demandée — et l'unicité qui s'adapte ─────────────────────

-- Null pour les deux jalons automatiques : personne ne les a demandés, un seuil les a posés.
alter table public.jalons_parcours
  add column if not exists declenche_par uuid references public.profiles(id) on delete set null;

comment on column public.jalons_parcours.declenche_par is
  'Admin qui a demandé cette enquête (0179). Null pour les jalons automatiques de 0130 : aucun humain ne les déclenche.';

-- L'unicité de 0130 — (student_id, jalon, total_heures_reference) — existe pour qu'un seuil déjà
-- franchi ne repose pas une enquête à chaque clôture suivante. Elle n'a aucun sens pour une
-- demande explicite : l'administration doit pouvoir redemander l'avis d'un élève un mois plus
-- tard, sur le même forfait. On la restreint donc aux jalons automatiques, au lieu de l'étendre
-- avec une colonne de date qui n'aurait servi qu'à la contourner.
alter table public.jalons_parcours
  drop constraint if exists jalons_parcours_unique;

create unique index if not exists jalons_parcours_unique_automatique
  on public.jalons_parcours (student_id, jalon, total_heures_reference)
  where jalon <> 'ponctuel';

-- ──────────────────────────────── 3. Vérification ────────────────────────────────
-- `drop constraint if exists` ne proteste jamais s'il ne trouve rien : on relit donc l'état réel
-- plutôt que de se fier à l'absence d'erreur (leçon du 2026-12-04 sur 0178).
select
  (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.jalons_parcours'::regclass and conname = 'jalons_parcours_jalon_check') as contrainte_jalon,
  (select count(*) from pg_constraint where conrelid = 'public.jalons_parcours'::regclass and conname = 'jalons_parcours_unique') as ancienne_unicite_restante,
  (select count(*) from pg_indexes where tablename = 'jalons_parcours' and indexname = 'jalons_parcours_unique_automatique') as nouvel_index_pose,
  (select count(*) from information_schema.columns where table_name = 'jalons_parcours' and column_name = 'declenche_par') as colonne_declenche_par;
