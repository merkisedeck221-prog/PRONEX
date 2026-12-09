-- =============================================================================
-- Retour arrière de 20261210090000_combos.sql (à exécuter à la main si besoin ;
-- rangé hors de supabase/migrations : il n'est jamais appliqué par `db push`).
-- Supprime le Combiné et ses données. Les crédits consommés par des versions déjà
-- générées restent consommés (comme un déblocage).
-- =============================================================================
begin;

drop function if exists public.archive_combo(uuid);
drop function if exists public.set_combo_leg_market(uuid, bigint, text);
drop function if exists public.remove_combo_leg(uuid, bigint);
drop function if exists public.add_combo_leg(uuid, bigint, text);
drop function if exists public.create_combo(text);
drop function if exists public.release_combo_cache(text);
drop function if exists public.fill_combo_cache(text, jsonb, integer);
drop function if exists public.claim_combo_cache(text, bigint, integer);
drop function if exists public.expire_stale_combo_versions();
drop function if exists public.finish_combo_version(uuid, jsonb, jsonb);
drop function if exists public.complete_combo_leg(uuid, jsonb);
drop function if exists public.fail_combo_leg(uuid, text, text, jsonb);
drop function if exists private.combo_refund_leg(uuid);
drop function if exists public.start_combo_version(uuid, bigint[], uuid, integer);
drop function if exists public.get_combo_quote(uuid, bigint[]);
drop function if exists private.combo_user_guard(uuid);
drop function if exists private.combo_lot_refusal(uuid, text);
drop function if exists private.combo_assign_lots(uuid, jsonb, boolean);
drop function if exists private.combo_plan(uuid, uuid, bigint[]);
drop function if exists private.combo_leg_mode(bigint);
drop function if exists private.combo_discount_pct(jsonb, integer);
drop function if exists public.combo_allocate_prices(integer[], integer);

drop table if exists public.combo_leg_cache;
alter table public.combo_version_legs disable trigger combo_version_legs_protect;
drop table if exists public.combo_version_legs;
drop function if exists private.protect_combo_version_leg();
drop table if exists public.combo_versions;
drop table if exists public.combo_legs;
drop table if exists public.combos;
drop table if exists public.combo_settings;

-- Lots : retour aux fonctions d'avant (20261202100000_credit_pack_lots.sql).
create or replace function private.protect_subscription()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.user_id is distinct from old.user_id or new.plan_code is distinct from old.plan_code
     or new.kind is distinct from old.kind or new.unit_cost is distinct from old.unit_cost
     or new.ai_level is distinct from old.ai_level or new.categories is distinct from old.categories
     or new.quota_total is distinct from old.quota_total or new.price_xof is distinct from old.price_xof
     or new.daily_unlock_limit is distinct from old.daily_unlock_limit
     or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
     or new.topup_id is distinct from old.topup_id or new.granted_by is distinct from old.granted_by then
    raise exception 'Abonnement % : conditions figées, non modifiables', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.create_subscription(p_user uuid, p_plan_code text, p_price integer, p_topup_id uuid, p_granted_by uuid, p_reason text)
returns public.subscriptions
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_plan  record;
  v_start timestamptz := now();
  v_row   public.subscriptions;
begin
  select sp.* into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then
    raise exception 'Formule % inconnue', p_plan_code using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('subscription:' || p_user::text, 0));
  if v_plan.kind = 'subscription' then
    select greatest(now(), coalesce(max(s.ends_at), now())) into v_start
      from public.subscriptions s where s.user_id = p_user and s.kind = 'subscription' and s.ends_at > now();
  end if;
  insert into public.subscriptions (user_id, plan_code, kind, ai_level, categories, quota_total, unit_cost, daily_unlock_limit, price_xof,
                                    starts_at, ends_at, topup_id, granted_by, grant_reason)
  values (p_user, v_plan.code, v_plan.kind, v_plan.ai_level, v_plan.categories, v_plan.monthly_quota, v_plan.unit_cost,
          v_plan.daily_unlock_limit, p_price, v_start, v_start + make_interval(days => v_plan.duration_days),
          p_topup_id, p_granted_by, p_reason)
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function private.create_subscription(uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;

alter table public.subscriptions drop column if exists combo_daily_legs;
alter table public.subscriptions drop column if exists combo_daily_regens;
alter table public.subscription_plans drop column if exists combo_daily_legs;
alter table public.subscription_plans drop column if exists combo_daily_regens;

commit;
