-- Une correction manuelle d'heures (0159) n'appartenait à AUCUNE classe — demande client du
-- 2026-12-04 : « il faudrait que toutes les informations du bloc heures suivies soient
-- modifiables depuis l'espace admin et que les informations modifiées soient prises en compte
-- dans les espaces professeurs et étudiants ».
--
-- CE QUI NE REMONTAIT PAS. Depuis 0146, un élève collectif ne lit ni le compteur global ni le
-- cumul de ses forfaits : il se mesure DANS SA CLASSE. La règle, posée en un seul endroit
-- (src/lib/heuresCollectif.ts), rattache une écriture de débit à une classe par deux chemins :
--
--   — la séance qu'elle décompte (`session_id`), cas courant ;
--   — à défaut de séance, le forfait qu'elle entame (`package_id`), cas des reprises
--     d'antériorité de 0140.
--
-- Une correction manuelle n'a ni l'un ni l'autre : elle porte `ajustement_id`, et la contrainte
-- `hour_ledger_une_seule_source` (0159) interdit précisément de lui adjoindre un `package_id`.
-- Résultat : l'admin saisissait « 4 h » sur la tuile d'un élève collectif, l'écriture partait
-- bien en base, et la tuile continuait d'afficher l'ancien chiffre — côté élève et côté
-- professeur aussi. Le compteur corrigé était invisible partout où il compte.
--
-- CETTE COLONNE EST CE QUATRIÈME CHEMIN, et seulement lui : `cohort_class_id` ne se renseigne
-- que sur une écriture de correction, pour dire dans quelle classe cette correction s'applique.
-- Elle reste hors de `hour_ledger_une_seule_source` — ce n'est pas une cinquième « source »
-- d'heures, c'est la portée d'une correction dont la source demeure `ajustement_id`.
--
-- AUCUNE DONNÉE À REPRENDRE : les onze corrections déjà enregistrées (vérifié en production le
-- 2026-12-04) concernent neuf élèves, tous en parcours individuel, donc tous mesurés sur le
-- compteur global, que ces écritures alimentaient déjà correctement. Le défaut était latent, pas
-- réalisé.
begin;

alter table public.hour_ledger
  add column if not exists cohort_class_id uuid references public.cohort_classes(id) on delete set null;

comment on column public.hour_ledger.cohort_class_id is
  'Classe de niveau dans laquelle une CORRECTION manuelle d''heures s''applique (0177). Renseignée '
  'uniquement sur les écritures qui portent `ajustement_id` : sans elle, la correction d''un élève '
  'collectif restait invisible sur sa fiche, son espace et celui de son professeur, la portée '
  'classe de 0146 ne sachant la rattacher à rien. Jamais renseignée sur une écriture de séance '
  '(c''est `sessions.cohort_class_id` qui fait foi) ni de reprise d''antériorité (le forfait la '
  'situe déjà).';

/* `on delete set null` et non `cascade` : supprimer une classe ne doit jamais effacer une
   écriture du grand livre — les heures ont bien été suivies. La correction redevient simplement
   non située, exactement l'état d'avant cette migration. */

/* La colonne n'a de sens que sur une correction. Le dire en base plutôt qu'en commentaire : une
   écriture de séance qui la porterait ferait compter ses heures deux fois dans la classe. */
alter table public.hour_ledger drop constraint if exists hour_ledger_classe_sur_ajustement;
alter table public.hour_ledger
  add constraint hour_ledger_classe_sur_ajustement
  check (cohort_class_id is null or ajustement_id is not null);

/* Lecture par élève et par classe : c'est ainsi que les quatre écrans la relisent (fiche
   étudiant, liste Étudiants, fiche candidat collectif, relances de fin de forfait). */
create index if not exists hour_ledger_cohort_class_idx
  on public.hour_ledger (cohort_class_id)
  where cohort_class_id is not null;

commit;
