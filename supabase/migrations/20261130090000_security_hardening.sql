-- Durcissement de la sécurité (30/11/2026, audit demandé par le porteur).
--
-- 1. Double authentification OBLIGATOIRE pour les administrateurs : is_admin()
--    n'est vraie que si la session a été validée par un code à usage unique
--    (niveau d'assurance « aal2 » du jeton Supabase). Toutes les politiques RLS
--    admin et les fonctions admin_* s'appuient sur is_admin() : un mot de passe
--    volé ne suffit plus pour lire ou modifier quoi que ce soit en tant qu'admin.
--    Les tâches du serveur (service_role) ne passent pas par is_admin().
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'
        and not p.is_banned
    );
$$;

-- 2. Défense en profondeur sur les profils : un utilisateur connecté ne peut
--    modifier QUE ses informations personnelles. Le rôle, la suspension,
--    l'acceptation des CGU, l'identifiant et la date de création ne sont plus
--    modifiables par l'API, même si le déclencheur protect_profile_columns
--    venait à être supprimé. Les changements de rôle et de suspension passent
--    par admin_set_user_role / admin_set_user_banned (SECURITY DEFINER).
revoke update on table public.profiles from anon, authenticated;
grant update (display_name, country, phone, timezone, updated_at) on table public.profiles to authenticated;
