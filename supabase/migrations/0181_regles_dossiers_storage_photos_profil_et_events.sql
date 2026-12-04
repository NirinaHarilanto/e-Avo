-- 0181 — Étend les règles de `photos-profil` et `events` à la table des DOSSIERS, `storage.prefixes`.
--
-- Suite de 0180. Les six règles de 0180 sont bien en place (vérifié dans `pg_policies`), et
-- pourtant tout dépôt reste refusé pour ces deux buckets — y compris pour un administrateur, et
-- y compris à la racine. Mesuré en production avec un vrai jeton :
--
--   signatures, tampons, pieces-jointes-emails   dépôt ACCEPTÉ
--   photos-profil, events                        INSERT, UPDATE *et* DELETE refusés
--
-- Les règles des uns et des autres sont pourtant jumelles : `events_storage_insert` dit exactement
-- la même chose que `pieces_jointes_emails_admin_insert`, qui fonctionne. Les deux lignes de
-- `storage.buckets` sont identiques champ par champ. Ni le drapeau « public », ni le dossier
-- parent, ni le type de fichier n'y changent quoi que ce soit : tous testés, tous écartés.
--
-- Ce qui reste : Supabase a ajouté une seconde table au stockage, `storage.prefixes`, qui tient la
-- liste des DOSSIERS. Elle a sa propre RLS, et toute écriture d'objet la touche aussi. Lors de son
-- introduction, les règles alors présentes sur `storage.objects` y ont été recopiées — d'où les
-- buckets d'avant qui marchent (`signatures` 0047, `tampons` 0104). `photos-profil` (0128) et
-- `events` (0130) sont arrivés après : leurs règles n'ont jamais eu de pendant sur les dossiers,
-- et sans lui, aucune écriture n'aboutit, quoi que disent les règles sur les objets.
--
-- Les règles ci-dessous sont donc le PENDANT exact de celles de 0180, à une adaptation près :
-- dans `storage.prefixes`, `name` est le chemin du dossier lui-même (« <profil> »), pas celui d'un
-- fichier. `storage.foldername()` y renverrait le dossier PARENT — vide pour un dossier de premier
-- niveau. On découpe donc `name` directement.
--
-- Le bloc est protégé par un test d'existence : sur une base où `storage.prefixes` n'existe pas
-- (version plus ancienne), la migration ne fait rien plutôt que d'échouer.

do $$
declare
  cible text;
  regle text;
  operation text;
begin
  if to_regclass('storage.prefixes') is null then
    raise notice 'storage.prefixes absente : rien à faire.';
    return;
  end if;

  foreach cible in array array['photos-profil', 'events'] loop
    -- Mêmes conditions qu'en 0180, transposées au nom d'un dossier.
    regle := case cible
      when 'photos-profil' then
        '(bucket_id = ''photos-profil'' and ((string_to_array(name, ''/''))[1] = auth.uid()::text or public.is_admin_etablissement()))'
      else
        '(bucket_id = ''events'' and public.is_admin_etablissement())'
    end;

    foreach operation in array array['select', 'insert', 'update', 'delete'] loop
      execute format(
        'drop policy if exists %I on storage.prefixes',
        replace(cible, '-', '_') || '_prefixes_' || operation
      );
      execute format(
        'create policy %I on storage.prefixes for %s to authenticated %s',
        replace(cible, '-', '_') || '_prefixes_' || operation,
        operation,
        case operation
          when 'insert' then 'with check ' || regle
          when 'update' then 'using ' || regle || ' with check ' || regle
          else 'using ' || regle
        end
      );
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Vérification — la liste de TOUTES les règles des dossiers. Elle doit contenir les 8 nouvelles
-- (`photos_profil_prefixes_*` et `events_prefixes_*`). Ce qu'elle contient par ailleurs
-- m'intéresse tout autant : c'est ce qui a permis aux autres buckets de fonctionner.
-- ---------------------------------------------------------------------------
select policyname, cmd, permissive, roles::text as roles,
       left(coalesce(with_check, qual), 80) as regle
from pg_policies
where schemaname = 'storage' and tablename = 'prefixes'
order by policyname;
