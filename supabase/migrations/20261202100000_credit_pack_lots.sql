-- ============================================================================
-- Packs de crédits à niveau + abonnement Illimité (décision du porteur, 01/12/2026)
--
-- Précise la migration 20261202090000_subscriptions.sql :
--   * STARTER 2 000 F, STANDARD 3 500 F, PREMIUM 5 000 F sont des PACKS DE CRÉDITS :
--       18 / 30 / 42 crédits, 1 pronostic = 6 crédits (3 / 5 / 7 pronostics),
--       chaque pack garde SON niveau (catégories + profondeur d'analyse),
--       crédits valables 30 jours après l'achat, plusieurs packs actifs en même temps
--       (les crédits qui expirent le plus tôt sont utilisés d'abord) ;
--   * seul ILLIMITÉ (7 000 F) est un abonnement mensuel : aucun crédit consommé,
--     limite quotidienne anti-abus, seul à donner le « match complet ».
-- Un pack ou un abonnement = une ligne de public.subscriptions (« lot ») :
--   quota_total / quota_used sont exprimés en CRÉDITS (null = illimité),
--   unit_cost = crédits débités par pronostic, figés à l'achat.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Formules : nature (pack / abonnement) et coût d'un pronostic
-- ---------------------------------------------------------------------------
alter table public.subscription_plans add column if not exists kind text not null default 'pack';
alter table public.subscription_plans add column if not exists unit_cost integer not null default 6;
comment on column public.subscription_plans.monthly_quota is
  'Pack : nombre de CRÉDITS du pack (null pour l''abonnement Illimité).';
comment on column public.subscription_plans.unit_cost is
  'Crédits débités par pronostic débloqué (0 pour l''abonnement Illimité).';
comment on column public.subscription_plans.duration_days is
  'Pack : validité des crédits après l''achat. Abonnement : durée de l''abonnement.';

update public.subscription_plans set kind = 'subscription', unit_cost = 0, monthly_quota = null where code = 'UNLIMITED';
update public.subscription_plans set kind = 'pack', unit_cost = 6, monthly_quota = 18, daily_unlock_limit = 100,
       description = 'Pack de 18 crédits (3 pronostics) : pronostics classiques, analyse essentielle.' where code = 'STARTER';
update public.subscription_plans set kind = 'pack', unit_cost = 6, monthly_quota = 30, daily_unlock_limit = 100,
       description = 'Pack de 30 crédits (5 pronostics) : classiques et Premium, analyse détaillée.' where code = 'STANDARD';
update public.subscription_plans set kind = 'pack', unit_cost = 6, monthly_quota = 42, daily_unlock_limit = 100,
       description = 'Pack de 42 crédits (7 pronostics) : classiques, Premium et VIP, analyse avancée.' where code = 'PREMIUM';
update public.subscription_plans set description = 'Abonnement mensuel : tout PRONEX AI sans consommer de crédits, analyse experte.'
 where code = 'UNLIMITED';
alter table public.subscription_plans drop constraint if exists subscription_plans_kind_check;
alter table public.subscription_plans add constraint subscription_plans_kind_check check (
  (kind = 'pack' and monthly_quota is not null and unit_cost between 1 and 1000 and monthly_quota >= unit_cost)
  or (kind = 'subscription' and monthly_quota is null and unit_cost = 0)
);
alter table public.subscription_plans drop constraint if exists subscription_plans_unit_cost_check;
alter table public.subscription_plans add constraint subscription_plans_unit_cost_check check (unit_cost between 0 and 1000);

-- Le code de formule détermine la nature : un pack ne peut pas devenir un abonnement (et inversement).
alter table public.subscription_plans drop constraint if exists subscription_plans_code_kind_check;
alter table public.subscription_plans add constraint subscription_plans_code_kind_check check ((code = 'UNLIMITED') = (kind = 'subscription'));

grant update (unit_cost) on table public.subscription_plans to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Lots (packs achetés et abonnements) : nature et coût figés
-- ---------------------------------------------------------------------------
alter table public.subscriptions add column if not exists kind text not null default 'pack';
alter table public.subscriptions add column if not exists unit_cost integer not null default 6;
-- Lots existants (base de test uniquement) : ILLIMITÉ = abonnement ; les autres deviennent des packs vides de quota converti.
update public.subscriptions set kind = 'subscription', unit_cost = 0 where plan_code = 'UNLIMITED' and kind <> 'subscription';
alter table public.subscriptions drop constraint if exists subscriptions_kind_check;
alter table public.subscriptions add constraint subscriptions_kind_check check (kind in ('pack', 'subscription') and unit_cost between 0 and 1000);
comment on column public.subscriptions.quota_total is 'Crédits du pack (null = abonnement Illimité).';
comment on column public.subscriptions.quota_used is 'Crédits déjà utilisés.';

create or replace function private.protect_subscription()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.user_id is distinct from old.user_id or new.plan_code is distinct from old.plan_code
     or new.ai_level is distinct from old.ai_level or new.categories is distinct from old.categories
     or new.quota_total is distinct from old.quota_total or new.price_xof is distinct from old.price_xof
     or new.daily_unlock_limit is distinct from old.daily_unlock_limit
     or new.kind is distinct from old.kind or new.unit_cost is distinct from old.unit_cost
     or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
     or new.topup_id is distinct from old.topup_id or new.granted_by is distinct from old.granted_by then
    raise exception 'Pack ou abonnement % : conditions figées, non modifiables', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Création : un pack est actif tout de suite (30 jours) ; un abonnement Illimité
-- commence à la fin de l'abonnement Illimité en cours.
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

-- ---------------------------------------------------------------------------
-- 3. Choix du lot qui paie un déblocage
--    Abonnement Illimité d'abord (rien n'est débité), sinon le pack qui couvre la
--    catégorie, a assez de crédits et expire le plus tôt (à égalité, le niveau le plus bas).
--    Le match complet (p_bundle) n'est couvert que par l'abonnement Illimité.
-- ---------------------------------------------------------------------------
create or replace function private.pick_lot(p_user uuid, p_category text, p_bundle boolean)
returns public.subscriptions
language sql
stable
security definer
set search_path to ''
as $$
  select s.* from public.subscriptions s
   where s.user_id = p_user and s.starts_at <= now() and s.ends_at > now()
     and p_category = any (s.categories)
     and (s.quota_total is null or s.quota_total - s.quota_used >= s.unit_cost)
     and (not p_bundle or s.kind = 'subscription')
   order by (s.kind = 'subscription') desc, s.ends_at asc, private.level_rank(s.ai_level) asc, s.created_at asc
   limit 1;
$$;
revoke all on function private.pick_lot(uuid, text, boolean) from public, anon, authenticated;

-- Raison d'un refus (aucun lot ne paie) : message précis pour l'utilisateur.
create or replace function private.lot_refusal(p_user uuid, p_category text, p_bundle boolean)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when p_bundle then jsonb_build_object('ok', false, 'code', 'PLAN_REQUIRED',
      'message', 'Le match complet est réservé à l''abonnement Illimité.')
    when exists (select 1 from public.subscriptions s where s.user_id = p_user and s.starts_at <= now() and s.ends_at > now()
                   and p_category = any (s.categories)) then jsonb_build_object('ok', false, 'code', 'QUOTA_EXHAUSTED',
      'message', 'Crédits insuffisants : rechargez un pack pour débloquer ce pronostic.')
    when exists (select 1 from public.subscriptions s where s.user_id = p_user and s.starts_at <= now() and s.ends_at > now()
                   and s.quota_total - s.quota_used >= s.unit_cost) then jsonb_build_object('ok', false, 'code', 'PLAN_REQUIRED',
      'message', 'Ce pronostic n''est pas inclus dans vos packs : choisissez un pack de niveau supérieur.')
    else jsonb_build_object('ok', false, 'code', 'NO_SUBSCRIPTION',
      'message', 'Achetez un pack de crédits ou l''abonnement Illimité pour accéder aux pronostics PRONEX AI.')
  end;
$$;
revoke all on function private.lot_refusal(uuid, text, boolean) from public, anon, authenticated;

-- Crédits rendus à un lot (match ou marché annulé, analyse impossible) tant qu'il est valable.
create or replace function private.restore_quota(p_subscription_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.subscriptions set quota_used = greatest(quota_used - unit_cost, 0)
   where id = p_subscription_id and quota_total is not null and ends_at > now();
$$;
revoke all on function private.restore_quota(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Déblocage
-- ---------------------------------------------------------------------------
create or replace function public.unlock_prediction(p_fixture_id bigint, p_market_code text default null::text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user        uuid := (select auth.uid());
  v_market      text := nullif(btrim(p_market_code), '');
  v_fixture     record;
  v_price_json  jsonb;
  v_price       integer;
  v_balance     integer;
  v_new_balance integer;
  v_tx_id       bigint;
  v_label       text;
  v_market_lbl  text;
  v_category    text;
  v_lot         public.subscriptions;
  v_today       integer;
  v_refusal     jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour débloquer un pronostic.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Les déblocages sont momentanément suspendus (maintenance).');
  end if;
  select f.id, f.kickoff_at, f.status_short, h.name as home_name, a.name as away_name
    into v_fixture
    from public.fixtures f
    join public.teams h on h.id = f.home_team_id
    join public.teams a on a.id = f.away_team_id
   where f.id = p_fixture_id;
  if not found or not public.is_fixture_visible(p_fixture_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce match n''est pas disponible.');
  end if;
  if v_fixture.status_short in ('PST', 'CANC', 'ABD', 'AWD', 'WO') then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce match est reporté ou annulé : les déblocages sont fermés.');
  end if;
  if v_fixture.kickoff_at <= now() or v_fixture.status_short not in ('NS', 'TBD') then
    return jsonb_build_object('ok', false, 'code', 'MATCH_STARTED', 'message', 'Le match a commencé : les déblocages sont fermés.');
  end if;
  if v_market is not null then
    select m.label, m.category into v_market_lbl, v_category from public.markets m where m.code = v_market and m.is_active;
    if v_market_lbl is null or not exists (
      select 1 from public.predictions p
       where p.fixture_id = p_fixture_id and p.market_code = v_market and p.status = 'published'
    ) then
      return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce pronostic n''est pas disponible.');
    end if;
  else
    v_market_lbl := 'match complet';
    v_category := 'vip';
    if not exists (
      select 1 from public.predictions p join public.markets m on m.code = p.market_code and m.is_active
       where p.fixture_id = p_fixture_id and p.status = 'published'
    ) then
      return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Aucun pronostic n''est disponible pour ce match.');
    end if;
  end if;
  -- Verrou par utilisateur : tous ses déblocages passent l'un après l'autre.
  select w.balance into v_balance from public.wallets w where w.user_id = v_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Portefeuille introuvable.');
  end if;
  if private.has_access(v_user, p_fixture_id, v_market) then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_UNLOCKED', 'message', 'Vous avez déjà débloqué ce pronostic.');
  end if;

  -- Pack ou abonnement qui couvre ce pronostic.
  select s.* into v_lot from public.subscriptions s
   where s.id = (private.pick_lot(v_user, v_category, v_market is null)).id
   for update;
  if v_lot.id is not null then
    if v_lot.kind = 'subscription' then
      select count(*) into v_today from public.unlocks u join public.subscriptions s on s.id = u.subscription_id
       where u.user_id = v_user and s.kind = 'subscription' and u.created_at > now() - interval '1 day';
      if v_today >= v_lot.daily_unlock_limit then
        return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT',
          'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.');
      end if;
    elsif v_lot.quota_total - v_lot.quota_used < v_lot.unit_cost then
      return private.lot_refusal(v_user, v_category, v_market is null);
    end if;
    if v_lot.quota_total is not null then
      update public.subscriptions set quota_used = quota_used + unit_cost where id = v_lot.id;
    end if;
    begin
      insert into public.unlocks (user_id, fixture_id, market_code, credits_spent, transaction_id, subscription_id, ai_level)
      values (v_user, p_fixture_id, v_market, 0, null, v_lot.id, v_lot.ai_level);
    exception when unique_violation then
      raise exception 'ALREADY_UNLOCKED' using errcode = 'P0001';
    end;
    update public.predictions p set is_locked = true
     where p.fixture_id = p_fixture_id and not p.is_locked and (v_market is null or p.market_code = v_market);
    return jsonb_build_object('ok', true, 'new_balance', v_balance, 'credits_spent', 0, 'market_code', v_market,
      'via', 'subscription', 'plan_code', v_lot.plan_code, 'ai_level', v_lot.ai_level,
      'pack_credits_spent', v_lot.unit_cost,
      'quota_remaining', case when v_lot.quota_total is null then null
                              else v_lot.quota_total - v_lot.quota_used - v_lot.unit_cost end);
  end if;

  -- Aucun pack ne couvre ce pronostic : anciens crédits du portefeuille (acquis avant les packs à niveau).
  v_refusal := private.lot_refusal(v_user, v_category, v_market is null);
  if v_balance <= 0 then
    return v_refusal;
  end if;
  v_price_json := private.compute_price(v_user, p_fixture_id, v_market);
  if not (v_price_json ->> 'ok')::boolean then
    return v_price_json;
  end if;
  v_price := (v_price_json ->> 'price')::integer;
  if v_balance < v_price then
    return v_refusal;
  end if;
  v_new_balance := v_balance - v_price;
  if v_price > 0 then
    update public.wallets set balance = v_new_balance where user_id = v_user;
    v_label := 'Déblocage : ' || v_fixture.home_name || ' – ' || v_fixture.away_name || ', ' || v_market_lbl;
    insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description, created_by)
    values (v_user, 'unlock', -v_price, v_new_balance, 'fixture', p_fixture_id::text, v_label, v_user)
    returning id into v_tx_id;
  end if;
  begin
    insert into public.unlocks (user_id, fixture_id, market_code, credits_spent, transaction_id)
    values (v_user, p_fixture_id, v_market, v_price, v_tx_id);
  exception when unique_violation then
    raise exception 'ALREADY_UNLOCKED' using errcode = 'P0001';
  end;
  update public.predictions p
     set is_locked = true
   where p.fixture_id = p_fixture_id
     and not p.is_locked
     and (v_market is null or p.market_code = v_market);
  return jsonb_build_object('ok', true, 'new_balance', v_new_balance, 'credits_spent', v_price, 'market_code', v_market, 'via', 'credits');
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Lecture des pronostics : « inclus » si un pack ou l'abonnement peut le payer
-- ---------------------------------------------------------------------------
create or replace function public.get_fixture_predictions(p_fixture_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_user        uuid := (select auth.uid());
  v_fixture     record;
  v_finished    boolean;
  v_reveal      boolean;
  v_open        boolean;
  v_bundle      boolean;
  v_bundle_json jsonb;
  v_price       jsonb;
  v_markets     jsonb := '[]'::jsonb;
  v_row         record;
  v_access      boolean;
  v_show        boolean;
  v_level       text;
  v_item        jsonb;
  v_analysis    jsonb := null;
  v_mode        text := private.setting('pricing_mode', '"both"') #>> '{}';
  v_lot         public.subscriptions;
  v_sub_json    jsonb := null;
  v_unlimited   public.subscriptions;
  v_best        integer := 0;
begin
  if not public.is_fixture_visible(p_fixture_id) then
    return null;
  end if;
  select f.kickoff_at, f.status_short into v_fixture from public.fixtures f where f.id = p_fixture_id;
  v_finished := v_fixture.status_short in ('FT', 'AET', 'PEN');
  v_reveal   := v_finished and coalesce((private.setting('reveal_after_match', 'true') #>> '{}')::boolean, true);
  v_open     := v_fixture.kickoff_at > now()
                and v_fixture.status_short in ('NS', 'TBD')
                and not coalesce((private.setting('maintenance_mode', 'false') #>> '{}')::boolean, false);
  v_bundle   := private.has_access(v_user, p_fixture_id, null);
  if v_user is not null then
    select s.* into v_unlimited from public.subscriptions s
     where s.user_id = v_user and s.kind = 'subscription' and s.starts_at <= now() and s.ends_at > now()
     order by s.ends_at desc limit 1;
    select jsonb_build_object(
             'unlimited', v_unlimited.id is not null,
             'unlimited_ends_at', v_unlimited.ends_at,
             'credits', coalesce(sum(s.quota_total - s.quota_used) filter (where s.kind = 'pack'), 0),
             'next_expiry', min(s.ends_at) filter (where s.kind = 'pack' and s.quota_total - s.quota_used > 0),
             'plan_code', coalesce(v_unlimited.plan_code, (array_agg(s.plan_code order by private.level_rank(s.ai_level) desc))[1]),
             'ai_level', coalesce(v_unlimited.ai_level, (array_agg(s.ai_level order by private.level_rank(s.ai_level) desc))[1]))
      into v_sub_json
      from public.subscriptions s
     where s.user_id = v_user and s.starts_at <= now() and s.ends_at > now()
       and (s.kind = 'subscription' or s.quota_total - s.quota_used > 0);
    if v_sub_json ->> 'plan_code' is null then v_sub_json := null; end if;
  end if;
  for v_row in
    select p.market_code, m.label, m.sort_order, m.category, p.status, m.is_active,
           p.selection, p.selection_label, p.probability, p.probabilities, p.confidence, p.reasoning, p.result
      from public.predictions p
      join public.markets m on m.code = p.market_code
     where p.fixture_id = p_fixture_id
     order by m.sort_order, p.market_code
  loop
    v_access := private.has_access(v_user, p_fixture_id, v_row.market_code);
    continue when not ((v_row.is_active and v_row.status = 'published') or v_access);
    v_show := v_access or (v_reveal and v_row.status = 'published');
    v_level := case when v_access then coalesce(private.access_level(v_user, p_fixture_id, v_row.market_code), 'expert') else 'expert' end;
    if v_access and v_reveal then v_level := 'expert'; end if;
    if v_access then v_best := greatest(v_best, private.level_rank(v_level)); end if;
    v_price := private.compute_price(v_user, p_fixture_id, v_row.market_code);
    v_lot := null;
    if v_user is not null and v_open and not v_access then
      v_lot := private.pick_lot(v_user, v_row.category, false);
    end if;
    v_item := jsonb_build_object(
      'code', v_row.market_code,
      'label', v_row.label,
      'category', v_row.category,
      'unlocked', v_access,
      'price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'price')::integer end,
      'purchasable', v_open and not v_access and (v_price ->> 'ok')::boolean,
      'included', v_lot.id is not null,
      'pack_cost', case when v_lot.id is not null then v_lot.unit_cost end,
      'revealed', v_show
    );
    if not v_show and v_row.result <> 'pending' then
      v_item := v_item || jsonb_build_object('result', v_row.result);
    end if;
    if v_show then
      v_item := v_item || jsonb_build_object(
        'depth', v_level,
        'selection', v_row.selection,
        'selection_label', v_row.selection_label,
        'probability', v_row.probability,
        'probabilities', v_row.probabilities,
        'confidence', v_row.confidence,
        'reasoning', case when v_level = 'essential' then private.short_reasoning(v_row.reasoning) else v_row.reasoning end,
        'result', v_row.result
      );
    end if;
    v_markets := v_markets || jsonb_build_array(v_item);
  end loop;
  v_price := private.compute_price(v_user, p_fixture_id, null);
  v_lot := null;
  if v_user is not null and v_open and not v_bundle then
    v_lot := private.pick_lot(v_user, 'vip', true);
  end if;
  v_bundle_json := jsonb_build_object(
    'unlocked', v_bundle,
    'offered', v_mode in ('per_match', 'both'),
    'price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'price')::integer end,
    'base_price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'base_price')::integer end,
    'purchasable', v_open and not v_bundle and (v_price ->> 'ok')::boolean and jsonb_array_length(v_markets) > 0,
    'included', v_lot.id is not null and jsonb_array_length(v_markets) > 0
  );
  if v_bundle or v_reveal or v_best >= 3 then
    select jsonb_build_object('summary', a.summary, 'key_factors', a.key_factors)
      into v_analysis
      from public.prediction_analyses a where a.fixture_id = p_fixture_id;
  end if;
  return jsonb_build_object(
    'fixture_id', p_fixture_id,
    'is_finished', v_finished,
    'unlocks_open', v_open,
    'pricing_mode', v_mode,
    'match_bundle', v_bundle_json,
    'markets', v_markets,
    'analysis', v_analysis,
    'subscription', v_sub_json
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Analyse à la demande : même choix de lot ; crédits du pack rendus en cas d'échec
-- ---------------------------------------------------------------------------
create or replace function public.request_generation(p_fixture_id bigint, p_market_code text, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user      uuid := (select auth.uid());
  v_market    text := nullif(btrim(p_market_code), '');
  v_fixture   record;
  v_req       record;
  v_label     text;
  v_category  text;
  v_window    integer := coalesce((private.setting('on_demand_window_hours', '168') #>> '{}')::integer, 168);
  v_price_j   jsonb;
  v_price     integer;
  v_balance   integer;
  v_tx_id     bigint;
  v_id        uuid := gen_random_uuid();
  v_lot       public.subscriptions;
  v_today     integer;
  v_refusal   jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour demander une analyse.');
  end if;
  if p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Requête invalide.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Les analyses sont momentanément suspendues (maintenance).');
  end if;
  if not coalesce((private.setting('on_demand_generation_enabled', 'true') #>> '{}')::boolean, true) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Les analyses à la demande sont désactivées.');
  end if;
  select * into v_req from public.generation_requests r where r.user_id = v_user and r.idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('ok', true, 'request_id', v_req.id, 'status', v_req.status, 'price', v_req.price, 'replayed', true);
  end if;
  select f.id, f.kickoff_at, f.status_short, h.name as home_name, a.name as away_name into v_fixture
    from public.fixtures f
    join public.teams h on h.id = f.home_team_id
    join public.teams a on a.id = f.away_team_id
   where f.id = p_fixture_id;
  if not found or not public.is_fixture_visible(p_fixture_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce match n''est pas disponible.');
  end if;
  if v_fixture.kickoff_at <= now() or v_fixture.status_short not in ('NS', 'TBD') then
    return jsonb_build_object('ok', false, 'code', 'MATCH_STARTED', 'message', 'Le match a commencé ou n''est plus programmé.');
  end if;
  if v_fixture.kickoff_at > now() + make_interval(hours => v_window) then
    return jsonb_build_object('ok', false, 'code', 'TOO_EARLY',
      'message', 'L''analyse sera possible ' || v_window || ' h avant le coup d''envoi.');
  end if;
  if v_market is not null then
    select m.label, m.category into v_label, v_category from public.markets m where m.code = v_market and m.is_active;
    if v_label is null then
      return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce type d''analyse n''est pas disponible.');
    end if;
  else
    v_label := 'analyse complète';
    v_category := 'vip';
  end if;
  select w.balance into v_balance from public.wallets w where w.user_id = v_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Portefeuille introuvable.');
  end if;
  if private.has_access(v_user, p_fixture_id, v_market) then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_UNLOCKED', 'message', 'Vous avez déjà accès à cette analyse.');
  end if;
  if exists (select 1 from public.predictions p join public.markets m on m.code = p.market_code and m.is_active
              where p.fixture_id = p_fixture_id and p.status = 'published'
                and (v_market is null or p.market_code = v_market)) then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_AVAILABLE', 'message', 'L''analyse est déjà disponible : débloquez-la directement.');
  end if;
  select * into v_req from public.generation_requests r
   where r.user_id = v_user and r.fixture_id = p_fixture_id
     and coalesce(r.market_code, '*') = coalesce(v_market, '*') and r.status in ('reserved', 'running');
  if found then
    return jsonb_build_object('ok', true, 'request_id', v_req.id, 'status', v_req.status, 'price', v_req.price, 'replayed', true);
  end if;
  if (select count(*) from public.generation_requests r where r.user_id = v_user and r.created_at > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('ok', false, 'code', 'RATE_LIMIT', 'message', 'Trop de demandes. Réessayez dans quelques minutes.');
  end if;

  select s.* into v_lot from public.subscriptions s
   where s.id = (private.pick_lot(v_user, v_category, v_market is null)).id
   for update;
  if v_lot.id is not null then
    if v_lot.kind = 'subscription' then
      select count(*) into v_today from public.unlocks u join public.subscriptions s on s.id = u.subscription_id
       where u.user_id = v_user and s.kind = 'subscription' and u.created_at > now() - interval '1 day';
      if v_today >= v_lot.daily_unlock_limit then
        return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT', 'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.');
      end if;
    end if;
    if v_lot.quota_total is not null then
      update public.subscriptions set quota_used = quota_used + unit_cost where id = v_lot.id;
    end if;
    insert into public.generation_requests (id, user_id, fixture_id, market_code, idempotency_key, price, hold_transaction_id, subscription_id)
    values (v_id, v_user, p_fixture_id, v_market, p_idempotency_key, 0, null, v_lot.id);
    return jsonb_build_object('ok', true, 'request_id', v_id, 'status', 'reserved', 'price', 0,
                              'new_balance', v_balance, 'replayed', false, 'via', 'subscription');
  end if;

  v_refusal := private.lot_refusal(v_user, v_category, v_market is null);
  if v_balance <= 0 then
    return v_refusal;
  end if;
  v_price_j := private.compute_price(v_user, p_fixture_id, v_market);
  if not (v_price_j ->> 'ok')::boolean then
    return v_price_j;
  end if;
  v_price := (v_price_j ->> 'price')::integer;
  if v_balance < v_price then
    return v_refusal;
  end if;
  if v_price > 0 then
    update public.wallets set balance = v_balance - v_price where user_id = v_user;
    insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description, created_by)
    values (v_user, 'unlock', -v_price, v_balance - v_price, 'generation_hold', v_id::text,
            'Analyse IA : ' || v_fixture.home_name || ' – ' || v_fixture.away_name || ', ' || v_label, v_user)
    returning id into v_tx_id;
  end if;
  insert into public.generation_requests (id, user_id, fixture_id, market_code, idempotency_key, price, hold_transaction_id)
  values (v_id, v_user, p_fixture_id, v_market, p_idempotency_key, v_price, v_tx_id);
  return jsonb_build_object('ok', true, 'request_id', v_id, 'status', 'reserved', 'price', v_price,
                            'new_balance', v_balance - v_price, 'replayed', false, 'via', 'credits');
end;
$function$;

create or replace function private.release_generation(p_request_id uuid, p_error text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_req     record;
  v_balance integer;
begin
  select * into v_req from public.generation_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_req.status in ('succeeded', 'failed') then
    return jsonb_build_object('ok', true, 'already_processed', true, 'status', v_req.status);
  end if;
  if v_req.price > 0 and v_req.hold_transaction_id is not null then
    select w.balance into v_balance from public.wallets w where w.user_id = v_req.user_id for update;
    update public.wallets set balance = v_balance + v_req.price where user_id = v_req.user_id;
    insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
    values (v_req.user_id, 'refund', v_req.price, v_balance + v_req.price, 'generation_release', v_req.id::text,
            'Réservation libérée : l''analyse IA n''a pas pu être produite');
  end if;
  if v_req.subscription_id is not null then
    perform private.restore_quota(v_req.subscription_id);
  end if;
  update public.generation_requests
     set status = 'failed', error = left(coalesce(p_error, 'Échec'), 1000), completed_at = now()
   where id = v_req.id;
  return jsonb_build_object('ok', true, 'status', 'failed', 'released', v_req.price,
                            'quota_released', v_req.subscription_id is not null);
end;
$function$;

create or replace function public.complete_generation(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_req      record;
  v_fixture  record;
  v_balance  integer;
  v_level    text;
begin
  select * into v_req from public.generation_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_req.status in ('succeeded', 'failed') then
    return jsonb_build_object('ok', true, 'already_processed', true, 'status', v_req.status);
  end if;
  select f.status_short, f.kickoff_at into v_fixture from public.fixtures f where f.id = v_req.fixture_id;
  if v_fixture.status_short in ('PST', 'CANC', 'ABD', 'AWD', 'WO') then
    return private.release_generation(v_req.id, 'Match reporté ou annulé pendant l''analyse');
  end if;
  if v_fixture.status_short not in ('NS', 'TBD') or v_fixture.kickoff_at <= now() then
    return private.release_generation(v_req.id, 'Le match a commencé pendant l''analyse');
  end if;
  if not exists (select 1 from public.predictions p join public.markets m on m.code = p.market_code and m.is_active
                  where p.fixture_id = v_req.fixture_id and p.status = 'published'
                    and (v_req.market_code is null or p.market_code = v_req.market_code)) then
    return private.release_generation(v_req.id, 'Aucun pronostic produit pour ce type d''analyse');
  end if;
  select w.balance into v_balance from public.wallets w where w.user_id = v_req.user_id for update;
  if private.has_access(v_req.user_id, v_req.fixture_id, v_req.market_code) then
    if v_req.price > 0 and v_req.hold_transaction_id is not null then
      update public.wallets set balance = v_balance + v_req.price where user_id = v_req.user_id;
      insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
      values (v_req.user_id, 'refund', v_req.price, v_balance + v_req.price, 'generation_release', v_req.id::text,
              'Réservation rendue : vous aviez déjà accès à cette analyse');
    end if;
    if v_req.subscription_id is not null then
      perform private.restore_quota(v_req.subscription_id);
    end if;
  else
    if v_req.subscription_id is not null then
      select s.ai_level into v_level from public.subscriptions s where s.id = v_req.subscription_id;
    end if;
    insert into public.unlocks (user_id, fixture_id, market_code, credits_spent, transaction_id, subscription_id, ai_level)
    values (v_req.user_id, v_req.fixture_id, v_req.market_code, v_req.price, v_req.hold_transaction_id, v_req.subscription_id, v_level);
    update public.predictions p set is_locked = true
     where p.fixture_id = v_req.fixture_id and not p.is_locked
       and (v_req.market_code is null or p.market_code = v_req.market_code);
  end if;
  update public.generation_requests set status = 'succeeded', completed_at = now(), error = null where id = v_req.id;
  perform private.notify(v_req.user_id, 'generation_ready', 'Analyse IA prête',
    'Votre analyse est disponible sur la fiche du match.', '/matchs/' || v_req.fixture_id, 'generation:' || v_req.id);
  return jsonb_build_object('ok', true, 'status', 'succeeded', 'fixture_id', v_req.fixture_id);
end;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Pilotage : ventes, crédits utilisés et coût IA par formule
-- ---------------------------------------------------------------------------
create or replace function public.admin_subscription_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then return private.forbidden(); end if;
  select jsonb_build_object('ok', true, 'plans', coalesce(jsonb_agg(row_to_json(x) order by x.sort_order), '[]'::jsonb))
    into v_result
    from (
      select sp.code, sp.name, sp.sort_order, sp.kind,
             (select count(*) from public.subscriptions s where s.plan_code = sp.code and s.starts_at <= now() and s.ends_at > now()
                and (s.kind = 'subscription' or s.quota_used < s.quota_total)) as active,
             (select count(*) from public.subscriptions s where s.plan_code = sp.code) as total,
             (select coalesce(sum(t.amount_xof), 0) from public.topups t
               where t.kind = 'subscription' and t.plan_code = sp.code and t.status = 'succeeded'
                 and t.provider <> 'mock') as revenue_xof,
             (select count(*) from public.unlocks u join public.subscriptions s on s.id = u.subscription_id
               where s.plan_code = sp.code and u.created_at > now() - interval '30 days') as unlocks_30d,
             (select coalesce(sum(greatest(s.quota_total - s.quota_used, 0)), 0) from public.subscriptions s
               where s.plan_code = sp.code and s.kind = 'pack' and s.ends_at <= now()) as credits_expired,
             (select count(*) from public.generation_requests r join public.subscriptions s on s.id = r.subscription_id
               where s.plan_code = sp.code and r.created_at > now() - interval '30 days') as generations_30d,
             (select round(coalesce(sum(run.cost_estimate_usd), 0)::numeric, 4)
                from public.ai_generation_runs run
               where run.created_at > now() - interval '30 days'
                 and run.fixture_id in (select r.fixture_id from public.generation_requests r
                                          join public.subscriptions s on s.id = r.subscription_id
                                         where s.plan_code = sp.code and r.created_at > now() - interval '30 days')) as ai_cost_usd_30d
        from public.subscription_plans sp
    ) x;
  return v_result;
end;
$$;
revoke all on function public.admin_subscription_stats() from public, anon;
grant execute on function public.admin_subscription_stats() to authenticated;

-- private.active_subscription n'est plus utilisée (remplacée par pick_lot).
drop function if exists private.active_subscription(uuid);
