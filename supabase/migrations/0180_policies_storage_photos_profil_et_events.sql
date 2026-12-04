-- 0180 — Rétablit les règles d'écriture des buckets `photos-profil` (0128) et `events` (0130).
--
-- Constat du 2026-12-04, signalé par le client : « Ajouter ma photo » renvoie
-- « new row violates row-level security policy ». Vérifié en production avec un vrai jeton
-- d'administrateur, en déposant un fichier dans chaque bucket :
--
--   signatures    <etablissement>/<profil>/…  (0047)  ACCEPTÉ
--   photos-profil <profil>/…                  (0128)  REFUSÉ
--   events        <etablissement>/…           (0130)  REFUSÉ
--
-- Les deux buckets EXISTENT pourtant, avec leur taille et leurs types d'images — l'`insert into
-- storage.buckets` de 0128 et de 0130 a donc bien tourné. Seuls leurs `create policy ... on
-- storage.objects` manquent à l'appel. `storage.objects` a RLS activée par Supabase : sans
-- policy, aucune écriture n'est possible, et le bucket reste définitivement vide — `photos-profil`
-- comptait en effet 0 fichier, deux mois après son ouverture.
--
-- Conséquence silencieuse pour `events` : l'image d'un événement n'a jamais pu être déposée
-- depuis l'espace admin non plus. Même oubli, même correctif, les deux sont donc rétablis ici.
--
-- Les règles ci-dessous sont RECOPIÉES À L'IDENTIQUE de 0128 et 0130 : cette migration ne décide
-- rien de nouveau, elle remet en place ce que ces deux-là annonçaient. Le `drop ... if exists`
-- devant chaque `create` la rend rejouable, et rattrape le cas où une policy du même nom
-- existerait avec un contenu différent.
--
-- La lecture n'est pas concernée : les deux buckets sont publics (une photo de profil et l'image
-- d'un événement s'affichent pour un visiteur anonyme, qui n'a aucun jeton pour demander une URL
-- signée). C'est bien l'écriture, et elle seule, qui était fermée.

-- ---------------------------------------------------------------------------
-- photos-profil : chacun la sienne, dans un dossier à son identifiant — plus l'administration,
-- qui dépose aussi les photos des témoignages (dossier `temoignages/`, AvisAdmin.tsx).
-- ---------------------------------------------------------------------------

drop policy if exists "photos_profil_storage_insert" on storage.objects;
create policy "photos_profil_storage_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'photos-profil'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin_etablissement())
  );

drop policy if exists "photos_profil_storage_update" on storage.objects;
create policy "photos_profil_storage_update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'photos-profil'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin_etablissement())
  )
  with check (
    bucket_id = 'photos-profil'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin_etablissement())
  );

drop policy if exists "photos_profil_storage_delete" on storage.objects;
create policy "photos_profil_storage_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'photos-profil'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin_etablissement())
  );

-- ---------------------------------------------------------------------------
-- events : réservé à l'administration, dans le dossier de son établissement.
-- ---------------------------------------------------------------------------

drop policy if exists "events_storage_insert" on storage.objects;
create policy "events_storage_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'events' and public.is_admin_etablissement());

drop policy if exists "events_storage_update" on storage.objects;
create policy "events_storage_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'events' and public.is_admin_etablissement())
  with check (bucket_id = 'events' and public.is_admin_etablissement());

drop policy if exists "events_storage_delete" on storage.objects;
create policy "events_storage_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'events' and public.is_admin_etablissement());

-- ---------------------------------------------------------------------------
-- Vérification — doit afficher 6 lignes. Si elle en affiche moins, c'est que l'exécution s'est
-- arrêtée en chemin : c'est exactement ce qui est arrivé à 0128 et à 0130.
-- ---------------------------------------------------------------------------
select policyname, cmd
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and (policyname like 'photos_profil_storage_%' or policyname like 'events_storage_%')
order by policyname;
