-- Suppression de la double authentification des administrateurs (10/12/2026,
-- décision du porteur, qui remplace celle de l'audit du 30/11/2026).
-- is_admin() ne demande plus une session « aal2 » : le rôle admin, sur un
-- compte non suspendu, suffit. Toutes les politiques RLS admin et les
-- fonctions admin_* continuent de passer par is_admin().
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and not p.is_banned
  );
$$;
