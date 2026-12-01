-- ============================================================================
-- Audit de sécurité du 30/11/2026 — lot 2
--   E2 : limitation des tentatives (connexion, inscription, mot de passe oublié,
--        vérification du mot de passe actuel) par adresse IP et par e-mail.
--        Supabase Auth limite déjà par IP, mais derrière Vercel il voit l'IP du
--        serveur : la limite par client est donc appliquée ici, côté serveur.
--   F2 : create_topup (ancienne interface, inutilisée par l'application) n'est
--        plus appelable par les utilisateurs (start_topup reste la seule entrée).
-- ============================================================================

-- Compteurs à fenêtre fixe. Les clés sont des empreintes SHA-256 calculées par
-- le serveur (aucune IP ni adresse e-mail en clair n'est stockée).
create table if not exists private.rate_limits (
  bucket       text        not null,
  key_hash     text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0 check (hits >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (bucket, key_hash)
);

comment on table private.rate_limits is
  'Compteurs de limitation des tentatives (audit E2). Schéma privé : accessible uniquement par public.check_rate_limit (SECURITY DEFINER, service_role).';

-- RLS activée sans aucune politique : aucun rôle client ne peut lire ni écrire.
alter table private.rate_limits enable row level security;
revoke all on table private.rate_limits from public, anon, authenticated;

drop trigger if exists set_updated_at on private.rate_limits;
create trigger set_updated_at before update on private.rate_limits
  for each row execute function public.set_updated_at();

create index if not exists rate_limits_window_idx on private.rate_limits (window_start);

/**
 * Enregistre une tentative et indique si elle est autorisée.
 * Renvoie { allowed, remaining, retry_after } (secondes avant la fin de la fenêtre).
 * Serveur uniquement (service_role) : jamais appelable depuis le navigateur.
 */
create or replace function public.check_rate_limit(
  p_bucket text,
  p_key_hash text,
  p_max integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_now   timestamptz := now();
  v_row   private.rate_limits;
begin
  if p_bucket is null or p_bucket !~ '^[a-z0-9_:-]{1,40}$' then
    raise exception 'check_rate_limit : catégorie invalide';
  end if;
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'check_rate_limit : empreinte invalide';
  end if;
  if p_max is null or p_max < 1 or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'check_rate_limit : paramètres invalides';
  end if;

  insert into private.rate_limits as r (bucket, key_hash, window_start, hits)
  values (p_bucket, p_key_hash, v_now, 1)
  on conflict (bucket, key_hash) do update
    set window_start = case
          when r.window_start <= v_now - make_interval(secs => p_window_seconds) then v_now
          else r.window_start end,
        hits = case
          when r.window_start <= v_now - make_interval(secs => p_window_seconds) then 1
          else r.hits + 1 end
  returning * into v_row;

  -- Ménage occasionnel des fenêtres expirées (plus d'un jour).
  if random() < 0.02 then
    delete from private.rate_limits where window_start < v_now - interval '1 day';
  end if;

  return jsonb_build_object(
    'allowed', v_row.hits <= p_max,
    'remaining', greatest(p_max - v_row.hits, 0),
    'retry_after', greatest(
      ceil(extract(epoch from (v_row.window_start + make_interval(secs => p_window_seconds) - v_now)))::integer, 0)
  );
end;
$$;

comment on function public.check_rate_limit(text, text, integer, integer) is
  'Limitation des tentatives (audit E2). service_role uniquement.';

revoke all on function public.check_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, text, integer, integer) to service_role;

-- F2 : ancienne interface de recharge, remplacée par start_topup.
revoke execute on function public.create_topup(bigint, text) from authenticated;
