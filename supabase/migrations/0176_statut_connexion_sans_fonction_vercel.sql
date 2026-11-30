-- La connexion ne passe plus par une fonction Vercel — signalé par le client le 2026-11-30 :
-- « au moment de l'authentification, l'accès se fait après quelques minutes au lieu de quelques
-- secondes ».
--
-- CE QUI PREND CES MINUTES, mesuré en production sur sept appels : `POST /api/auth/verifier-email`
-- répond en 0,95 s, 1,77 s, 4,42 s, 6,85 s, 10,72 s, 12,41 s et jusqu'à **25,09 s**. Toujours en
-- HTTP 200, avec la bonne réponse : le temps est intégralement du démarrage à froid de la
-- fonction. Le reste du parcours est rapide — `signInWithPassword` répond en 120 ms, la base en
-- 143 à 360 ms, les fichiers statiques en 56 ms.
--
-- Cette route est la plus exposée au froid de toutes : elle est en POST (jamais mise en cache
-- par Vercel) et rarement appelée, donc presque toujours réveillée depuis zéro. Et elle est la
-- PREMIÈRE chose que fait quelqu'un qui se connecte.
--
-- Or elle ne fait qu'une chose : lire `profiles.mot_de_passe_defini` pour une adresse, afin que
-- l'écran sache s'il doit proposer un champ mot de passe ou un bouton « définir mon mot de
-- passe » (0043). Une fonction serverless entière pour la lecture d'une ligne. La voici en RPC,
-- appelée directement par le navigateur : Vercel sort du chemin, et la connexion démarre sur les
-- 150 à 350 ms de la base.
--
-- POURQUOI `security definer` : `profiles` est protégée par RLS et un visiteur non connecté n'y
-- a évidemment aucun accès. La fonction ne rend jamais la ligne, seulement l'un des quatre mots
-- ci-dessous — exactement ce que la route publique rendait déjà.
--
-- LA LIMITE DE DÉBIT PASSE DE L'IP À L'ADRESSE. Postgres ne connaît pas l'IP de l'appelant, mais
-- c'est de toute façon l'ADRESSE qu'un script chercherait à énumérer, et le plafond par IP avait
-- un défaut que ce changement corrige : à 10 par heure et par IP, le onzième utilisateur d'un
-- même réseau (bureau, cybercafé — le cas est déjà signalé ailleurs dans ce code pour
-- `inscrire-test`) se voyait refuser sa connexion. Vingt tentatives par heure pour UNE adresse
-- laissent toute latitude à une personne qui se trompe, et arrêtent net l'énumération.
begin;

create or replace function public.statut_connexion_email(p_email text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(p_email));
  v_defini boolean;
begin
  if v_email is null or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    return 'invalide';
  end if;

  if not public.verifier_limite_debit('statut-connexion:' || v_email, 20, 3600) then
    return 'trop_de_tentatives';
  end if;

  /* `status <> 'suspended'` dans la requête et non après : un compte supprimé peut garder
     l'adresse d'un compte réel recréé depuis, et deux lignes pour la même adresse faisaient
     échouer la recherche entière (incident du 2026-09-23, l'écran répondait « adresse inconnue »
     à un compte pourtant actif). Le `limit 1` dit la même prudence une seconde fois. */
  select mot_de_passe_defini
    into v_defini
    from public.profiles
   where email = v_email
     and status <> 'suspended'
   limit 1;

  if not found then
    return 'inconnu';
  end if;

  -- `mot_de_passe_defini` nul vaut « pas encore défini », comme le faisait la route.
  return case when v_defini then 'pret' else 'sans_mot_de_passe' end;
end;
$$;

comment on function public.statut_connexion_email(text) is
  'Première étape de l''écran de connexion : dit si une adresse est inconnue, prête, ou sans mot '
  'de passe défini (0176). Remplace la route Vercel du même nom, dont le démarrage à froid '
  'coûtait jusqu''à 25 s à chaque connexion. Plafonnée à 20 tentatives par heure et par adresse.';

/* Appelable sans compte : c'est tout l'objet d'un écran de connexion. Le `revoke` d'abord, pour
   ne pas dépendre des droits par défaut de la base. */
revoke all on function public.statut_connexion_email(text) from public;
grant execute on function public.statut_connexion_email(text) to anon, authenticated;

commit;
