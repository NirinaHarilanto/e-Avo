-- 0181 — Ajoute la règle de LECTURE qui manquait à `photos-profil` (0128) et `events` (0130).
--
-- C'est l'explication du refus que 0180 n'avait pas levé. Dans l'inventaire des règles du
-- stockage, les deux seuls buckets dépourvus de règle `select` sont exactement les deux qui
-- refusaient toute écriture :
--
--   signatures             select, insert, update, delete   dépôt ACCEPTÉ
--   tampons                select, insert, update, delete   dépôt ACCEPTÉ
--   pieces-jointes-emails  select, insert, delete           dépôt ACCEPTÉ
--   photos-profil                  insert, update, delete   REFUSÉ
--   events                         insert, update, delete   REFUSÉ
--
-- Déposer un fichier ne se résume pas à écrire une ligne : le service de stockage relit celle
-- qu'il vient d'écrire, et cherche la ligne existante avant de la remplacer ou de l'effacer. Sans
-- droit de lecture, ces trois gestes échouent — d'où le « Access denied » renvoyé à la
-- suppression, là où l'insertion parlait de règle violée.
--
-- 0128 et 0130 ont omis cette règle en raisonnant « le bucket est public, la lecture est donc
-- ouverte à tous ». C'est vrai de l'image affichée dans un navigateur, servie par l'adresse
-- publique sans passer par ces règles ; c'est faux du dépôt, qui lui est authentifié et soumis à
-- la RLS. 0180 a recopié ce raisonnement sans le questionner.
--
-- Les conditions reprennent mot pour mot celles de l'écriture (0180) : chacun lit ce qu'il peut
-- écrire, ni plus, ni moins. C'est délibérément plus étroit que l'adresse publique du bucket —
-- une règle de lecture large n'apporterait rien ici (l'image est déjà publique par son URL) et
-- ouvrirait l'inventaire du bucket à n'importe quel compte connecté.
--
-- Vérifié avant écriture : aucune règle `select` du même nom n'existe sur `storage.objects`, et
-- les quatre autres buckets ne sont pas touchés.

drop policy if exists "photos_profil_storage_select" on storage.objects;
create policy "photos_profil_storage_select"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'photos-profil'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin_etablissement())
  );

drop policy if exists "events_storage_select" on storage.objects;
create policy "events_storage_select"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'events' and public.is_admin_etablissement());

-- ---------------------------------------------------------------------------
-- Vérification — doit afficher 8 lignes : les 6 de 0180, plus les 2 ci-dessus.
-- ---------------------------------------------------------------------------
select policyname, cmd
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and (policyname like 'photos_profil_storage_%' or policyname like 'events_storage_%')
order by policyname;
