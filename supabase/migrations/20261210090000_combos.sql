-- =============================================================================
-- Combiné multi-matchs (décision du porteur, 09/12/2026)
--
-- Un combiné regroupe 2 à 8 matchs (avant-match et/ou en direct). Chaque génération
-- crée une VERSION personnelle : un pronostic par match + une analyse globale.
-- Les pronostics partagés (predictions) ne sont jamais modifiés (RG-F5-6 intact).
--
-- Règles de sécurité :
--   * aucune écriture directe : uniquement des fonctions SQL (auth.uid() pour
--     l'utilisateur, service_role pour le moteur) ;
--   * le prix est calculé ici, jamais reçu du navigateur ; la confirmation porte
--     le coût attendu et est refusée s'il a changé ;
--   * débit tout ou rien sous le verrou du portefeuille, clé d'idempotence
--     (un double clic ne débite qu'une fois) ;
--   * un match qui échoue, est exclu ou commence pendant la génération est
--     remboursé à son lot d'origine (combo_version_legs = journal du débit) ;
--   * le contenu enregistré est déjà adapté au niveau du lot qui a payé :
--     la lecture par la RLS ne renvoie jamais plus que ce qui a été payé.
--
-- Réversible : supabase/rollbacks/20261210090000_combos_down.sql.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Réglages (une seule ligne, lisible par tous pour afficher les prix)
-- ---------------------------------------------------------------------------
create table public.combo_settings (
  id                         boolean primary key default true check (id),
  is_enabled                 boolean not null default true,
  prematch_leg_cost          integer not null default 6 check (prematch_leg_cost between 1 and 1000),
  live_surcharge             integer not null default 2 check (live_surcharge between 0 and 1000),
  regen_leg_cost             integer not null default 3 check (regen_leg_cost between 1 and 1000),
  min_legs                   integer not null default 2 check (min_legs between 2 and 20),
  max_legs                   integer not null default 8 check (max_legs between 2 and 20),
  discounts                  jsonb not null default '[{"min_legs": 4, "pct": 10}]'::jsonb
                               check (jsonb_typeof(discounts) = 'array'),
  regen_cooldown_prematch_s  integer not null default 60 check (regen_cooldown_prematch_s between 0 and 3600),
  regen_cooldown_live_s      integer not null default 20 check (regen_cooldown_live_s between 0 and 3600),
  cache_ttl_prematch_s       integer not null default 1800 check (cache_ttl_prematch_s between 0 and 86400),
  cache_ttl_live_s           integer not null default 45 check (cache_ttl_live_s between 0 and 3600),
  leg_timeout_prematch_ms    integer not null default 25000 check (leg_timeout_prematch_ms between 2000 and 55000),
  leg_timeout_live_ms        integer not null default 12000 check (leg_timeout_live_ms between 2000 and 55000),
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  constraint combo_settings_legs_check check (min_legs <= max_legs)
);
comment on table public.combo_settings is 'Réglages du Combiné (ligne unique). Modifiés par l''administration (journalisé).';
insert into public.combo_settings (id) values (true);

create trigger combo_settings_set_updated_at
  before update on public.combo_settings
  for each row execute function public.set_updated_at();

alter table public.combo_settings enable row level security;
create policy combo_settings_select on public.combo_settings
  for select to anon, authenticated using (true);
create policy combo_settings_admin_update on public.combo_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke insert, delete on public.combo_settings from anon, authenticated;
revoke update on public.combo_settings from anon;

-- ---------------------------------------------------------------------------
-- 2. Limites quotidiennes du Combiné pour l'abonnement Illimité
--    (null = pas de limite propre ; les packs sont limités par leurs crédits)
-- ---------------------------------------------------------------------------
alter table public.subscription_plans add column combo_daily_legs integer check (combo_daily_legs is null or combo_daily_legs >= 0);
alter table public.subscription_plans add column combo_daily_regens integer check (combo_daily_regens is null or combo_daily_regens >= 0);
update public.subscription_plans set combo_daily_legs = 60, combo_daily_regens = 20 where kind = 'subscription';

alter table public.subscriptions add column combo_daily_legs integer;
alter table public.subscriptions add column combo_daily_regens integer;
-- Lots Illimité déjà achetés : mêmes limites que l'offre (colonnes nouvelles, pas encore figées).
update public.subscriptions set combo_daily_legs = 60, combo_daily_regens = 20 where kind = 'subscription';

-- Conditions figées : les nouvelles colonnes rejoignent la liste protégée.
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
     or new.combo_daily_legs is distinct from old.combo_daily_legs
     or new.combo_daily_regens is distinct from old.combo_daily_regens
     or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
     or new.topup_id is distinct from old.topup_id or new.granted_by is distinct from old.granted_by then
    raise exception 'Abonnement % : conditions figées, non modifiables', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Création d'un lot : recopie aussi les limites du Combiné.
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
  insert into public.subscriptions (user_id, plan_code, kind, ai_level, categories, quota_total, unit_cost, daily_unlock_limit,
                                    combo_daily_legs, combo_daily_regens, price_xof,
                                    starts_at, ends_at, topup_id, granted_by, grant_reason)
  values (p_user, v_plan.code, v_plan.kind, v_plan.ai_level, v_plan.categories, v_plan.monthly_quota, v_plan.unit_cost,
          v_plan.daily_unlock_limit, v_plan.combo_daily_legs, v_plan.combo_daily_regens, p_price,
          v_start, v_start + make_interval(days => v_plan.duration_days),
          p_topup_id, p_granted_by, p_reason)
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function private.create_subscription(uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Tables du Combiné
-- ---------------------------------------------------------------------------
create table public.combos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  title       text not null default 'Mon combiné' check (char_length(title) between 1 and 80),
  status      text not null default 'active' check (status in ('active', 'archived')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index combos_user_idx on public.combos (user_id, created_at desc);
create trigger combos_set_updated_at before update on public.combos
  for each row execute function public.set_updated_at();

create table public.combo_legs (
  id             uuid primary key default gen_random_uuid(),
  combo_id       uuid not null references public.combos (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  fixture_id     bigint not null references public.fixtures (id) on delete restrict,
  forced_market  text references public.markets (code),
  position       integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (combo_id, fixture_id)
);
create index combo_legs_user_idx on public.combo_legs (user_id);
create index combo_legs_fixture_idx on public.combo_legs (fixture_id);
create trigger combo_legs_set_updated_at before update on public.combo_legs
  for each row execute function public.set_updated_at();

create table public.combo_versions (
  id                uuid primary key default gen_random_uuid(),
  combo_id          uuid not null references public.combos (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  version_no        integer not null check (version_no >= 1),
  kind              text not null check (kind in ('full', 'leg')),
  idempotency_key   uuid not null,
  status            text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  subtotal          integer not null default 0 check (subtotal >= 0),
  discount_pct      integer not null default 0 check (discount_pct between 0 and 90),
  credits_charged   integer not null default 0 check (credits_charged >= 0),
  credits_refunded  integer not null default 0 check (credits_refunded >= 0),
  summary           jsonb,
  latency_ms        integer,
  first_leg_ms      integer,
  tokens_in         integer,
  tokens_out        integer,
  cost_usd          numeric(10, 6),
  cache_hits        integer,
  finished_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, idempotency_key),
  unique (combo_id, version_no)
);
create index combo_versions_combo_idx on public.combo_versions (combo_id, version_no desc);
create index combo_versions_running_idx on public.combo_versions (created_at) where status = 'running';
create trigger combo_versions_set_updated_at before update on public.combo_versions
  for each row execute function public.set_updated_at();

create table public.combo_version_legs (
  id               uuid primary key default gen_random_uuid(),
  version_id       uuid not null references public.combo_versions (id) on delete cascade,
  combo_id         uuid not null references public.combos (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  fixture_id       bigint not null references public.fixtures (id) on delete restrict,
  position         integer not null default 0,
  mode             text not null check (mode in ('prematch', 'live')),
  status           text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'excluded')),
  forced_market    text,
  category         text not null default 'classic' check (category in ('classic', 'premium', 'vip')),
  is_regen         boolean not null default false,
  market           text check (market is null or char_length(market) between 1 and 40),
  selection        text check (selection is null or char_length(selection) between 1 and 60),
  selection_label  text check (selection_label is null or char_length(selection_label) between 1 and 120),
  probability      smallint check (probability is null or probability between 1 and 99),
  confidence       smallint check (confidence is null or confidence between 5 and 90),
  risk             text check (risk is null or risk in ('low', 'medium', 'high')),
  reasoning        text check (reasoning is null or char_length(reasoning) between 1 and 1200),
  alternative      jsonb,
  data_snapshot    jsonb,
  subscription_id  uuid references public.subscriptions (id) on delete set null,
  via              text check (via is null or via in ('pack', 'subscription')),
  ai_level         text,
  credits_charged  integer not null default 0 check (credits_charged >= 0),
  refunded_at      timestamptz,
  result           text not null default 'pending' check (result in ('pending', 'won', 'lost', 'void')),
  settled_at       timestamptz,
  latency_ms       integer,
  cache_hit        boolean,
  retries          smallint,
  tokens_in        integer,
  tokens_out       integer,
  cost_usd         numeric(10, 6),
  error            text check (error is null or char_length(error) <= 300),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint combo_version_legs_content_check check (
    status <> 'succeeded' or (market is not null and selection is not null and probability is not null
                              and confidence is not null and risk is not null and reasoning is not null)
  )
);
comment on table public.combo_version_legs is
  'Matchs d''une version de combiné : journal du débit (lot, crédits, remboursement) et contenu figé. Écrits uniquement par les fonctions SQL.';
create index combo_version_legs_version_idx on public.combo_version_legs (version_id, position);
create index combo_version_legs_combo_fixture_idx on public.combo_version_legs (combo_id, fixture_id, created_at desc);
create index combo_version_legs_user_day_idx on public.combo_version_legs (user_id, created_at) where via = 'subscription';
create index combo_version_legs_pending_idx on public.combo_version_legs (fixture_id) where status = 'succeeded' and result = 'pending';
create index combo_version_legs_subscription_idx on public.combo_version_legs (subscription_id);
create trigger combo_version_legs_set_updated_at before update on public.combo_version_legs
  for each row execute function public.set_updated_at();

-- Contenu figé : une fois sorti de « pending », seuls le remboursement et la résolution évoluent.
create or replace function private.protect_combo_version_leg()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Seule la suppression en cascade (compte, combiné ou version déjà supprimés) est permise.
    if exists (select 1 from public.combo_versions v where v.id = old.version_id)
       and exists (select 1 from public.combos c where c.id = old.combo_id)
       and exists (select 1 from public.profiles p where p.id = old.user_id) then
      raise exception 'Match de combiné % : suppression interdite', old.id using errcode = 'P0001';
    end if;
    return old;
  end if;
  if new.version_id is distinct from old.version_id or new.combo_id is distinct from old.combo_id
     or new.user_id is distinct from old.user_id or new.fixture_id is distinct from old.fixture_id
     or new.mode is distinct from old.mode or new.is_regen is distinct from old.is_regen
     or new.category is distinct from old.category or new.forced_market is distinct from old.forced_market
     or new.subscription_id is distinct from old.subscription_id or new.via is distinct from old.via
     or new.ai_level is distinct from old.ai_level or new.credits_charged is distinct from old.credits_charged
     or new.created_at is distinct from old.created_at then
    raise exception 'Match de combiné % : débit figé', old.id using errcode = 'P0001';
  end if;
  if old.refunded_at is not null and new.refunded_at is distinct from old.refunded_at then
    raise exception 'Match de combiné % : déjà remboursé', old.id using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and (
       new.status is distinct from old.status or new.market is distinct from old.market
    or new.selection is distinct from old.selection or new.selection_label is distinct from old.selection_label
    or new.probability is distinct from old.probability or new.confidence is distinct from old.confidence
    or new.risk is distinct from old.risk or new.reasoning is distinct from old.reasoning
    or new.alternative is distinct from old.alternative or new.data_snapshot is distinct from old.data_snapshot) then
    raise exception 'Match de combiné % : contenu figé', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger combo_version_legs_protect
  before update or delete on public.combo_version_legs
  for each row execute function private.protect_combo_version_leg();

-- Cache partagé des analyses identiques (même match, mêmes données, même niveau) :
-- serveur uniquement (RLS sans politique, aucun droit pour anon / authenticated).
create table public.combo_leg_cache (
  cache_key   text primary key check (char_length(cache_key) between 8 and 300),
  fixture_id  bigint not null references public.fixtures (id) on delete cascade,
  status      text not null check (status in ('pending', 'ready')),
  output      jsonb,
  claimed_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index combo_leg_cache_expires_idx on public.combo_leg_cache (expires_at);
create trigger combo_leg_cache_set_updated_at before update on public.combo_leg_cache
  for each row execute function public.set_updated_at();

-- RLS : lecture par le propriétaire (et l'admin) ; aucune écriture directe.
alter table public.combos enable row level security;
alter table public.combo_legs enable row level security;
alter table public.combo_versions enable row level security;
alter table public.combo_version_legs enable row level security;
alter table public.combo_leg_cache enable row level security;

create policy combos_select on public.combos
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy combo_legs_select on public.combo_legs
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy combo_versions_select on public.combo_versions
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy combo_version_legs_select on public.combo_version_legs
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());

revoke all on public.combos, public.combo_legs, public.combo_versions, public.combo_version_legs from anon;
revoke insert, update, delete, truncate on public.combos, public.combo_legs, public.combo_versions, public.combo_version_legs from authenticated;
revoke all on public.combo_leg_cache from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Prix (miroir exact de lib/combos/pricing.ts, test croisé)
-- ---------------------------------------------------------------------------

-- Remise répartie sur les matchs : total = plancher(somme × (100 − remise) / 100),
-- chaque match reçoit plancher(base × total / somme), le reste (+1) va aux premiers matchs.
create or replace function public.combo_allocate_prices(p_bases integer[], p_pct integer)
returns integer[]
language plpgsql
immutable
set search_path to ''
as $$
declare
  v_sum   integer := 0;
  v_total integer;
  v_out   integer[] := '{}';
  v_rest  integer;
  i       integer;
begin
  if p_bases is null or cardinality(p_bases) = 0 then
    return '{}';
  end if;
  for i in 1 .. cardinality(p_bases) loop
    v_sum := v_sum + greatest(p_bases[i], 0);
  end loop;
  if v_sum = 0 then
    return array_fill(0, array[cardinality(p_bases)]);
  end if;
  v_total := (v_sum * (100 - least(greatest(coalesce(p_pct, 0), 0), 90))) / 100;
  v_rest := v_total;
  for i in 1 .. cardinality(p_bases) loop
    v_out := v_out || ((greatest(p_bases[i], 0) * v_total) / v_sum);
    v_rest := v_rest - v_out[i];
  end loop;
  i := 1;
  while v_rest > 0 loop
    if p_bases[i] > 0 then
      v_out[i] := v_out[i] + 1;
      v_rest := v_rest - 1;
    end if;
    i := i % cardinality(p_bases) + 1;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.combo_allocate_prices(integer[], integer) from public, anon;
grant execute on function public.combo_allocate_prices(integer[], integer) to authenticated, service_role;

-- Plus forte remise applicable à n matchs payants.
create or replace function private.combo_discount_pct(p_discounts jsonb, p_legs integer)
returns integer
language sql
immutable
set search_path to ''
as $$
  select coalesce(max(least(greatest((d ->> 'pct')::integer, 0), 90)), 0)
    from jsonb_array_elements(coalesce(p_discounts, '[]'::jsonb)) d
   where (d ->> 'min_legs')::integer <= p_legs;
$$;
revoke all on function private.combo_discount_pct(jsonb, integer) from public, anon, authenticated;

-- Mode d'un match : direct (1re / 2e mi-temps, mi-temps), avant-match (pas commencé),
-- sinon exclu avec la raison.
create or replace function private.combo_leg_mode(p_fixture_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_f  record;
  v_lf record;
begin
  select f.status_short, f.kickoff_at into v_f from public.fixtures f where f.id = p_fixture_id;
  if not found or not public.is_fixture_visible(p_fixture_id) then
    return jsonb_build_object('mode', null, 'reason', 'HIDDEN');
  end if;
  select lf.is_live, lf.status_short, lf.event_version into v_lf from public.live_fixtures lf where lf.fixture_id = p_fixture_id;
  if v_lf.is_live and v_lf.status_short in ('1H', 'HT', '2H') then
    return jsonb_build_object('mode', 'live', 'event_version', v_lf.event_version);
  end if;
  if v_f.status_short in ('NS', 'TBD') and v_f.kickoff_at > now() then
    return jsonb_build_object('mode', 'prematch');
  end if;
  if v_f.status_short in ('FT', 'AET', 'PEN', 'PST', 'CANC', 'ABD', 'AWD', 'WO') then
    return jsonb_build_object('mode', null, 'reason', 'FINISHED');
  end if;
  return jsonb_build_object('mode', null, 'reason', 'LOCKED');
end;
$$;
revoke all on function private.combo_leg_mode(bigint) from public, anon, authenticated;

-- Liste des matchs à générer, avec mode, prix et refus éventuel (aucun débit).
-- p_fixture_ids null = tous les matchs du combiné.
create or replace function private.combo_plan(p_user uuid, p_combo_id uuid, p_fixture_ids bigint[])
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_set      public.combo_settings;
  v_combo    public.combos;
  v_leg      record;
  v_mode     jsonb;
  v_regen    boolean;
  v_last     timestamptz;
  v_cooldown integer;
  v_wait     integer := 0;
  v_legs     jsonb := '[]'::jsonb;
  v_bases    integer[] := '{}';
  v_prices   integer[];
  v_paid     integer := 0;
  v_total_legs integer;
  v_pct      integer;
  v_subtotal integer := 0;
  v_kind     text;
  v_item     jsonb;
  i          integer := 0;
  j          integer := 0;
begin
  select * into v_set from public.combo_settings where id;
  if not v_set.is_enabled then
    return jsonb_build_object('ok', false, 'code', 'DISABLED', 'message', 'Le Combiné est momentanément indisponible.');
  end if;
  select * into v_combo from public.combos c where c.id = p_combo_id;
  if v_combo.id is null or v_combo.user_id <> p_user then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Combiné introuvable.');
  end if;
  if v_combo.status <> 'active' then
    return jsonb_build_object('ok', false, 'code', 'ARCHIVED', 'message', 'Ce combiné est archivé.');
  end if;
  select count(*) into v_total_legs from public.combo_legs l where l.combo_id = p_combo_id;
  if p_fixture_ids is not null and exists (
       select 1 from unnest(p_fixture_ids) x(fid)
        where not exists (select 1 from public.combo_legs l where l.combo_id = p_combo_id and l.fixture_id = x.fid)) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_LEGS', 'message', 'Un des matchs demandés ne fait pas partie du combiné.');
  end if;
  v_kind := case when p_fixture_ids is null or cardinality(p_fixture_ids) >= v_total_legs then 'full' else 'leg' end;

  for v_leg in
    select l.fixture_id, l.forced_market, l.position, coalesce(m.category, 'classic') as category
      from public.combo_legs l
      left join public.markets m on m.code = l.forced_market
     where l.combo_id = p_combo_id and (p_fixture_ids is null or l.fixture_id = any (p_fixture_ids))
     order by l.position, l.created_at
  loop
    v_mode := private.combo_leg_mode(v_leg.fixture_id);
    v_regen := exists (select 1 from public.combo_version_legs vl
                        where vl.combo_id = p_combo_id and vl.fixture_id = v_leg.fixture_id and vl.status = 'succeeded');
    v_item := jsonb_build_object('fixture_id', v_leg.fixture_id, 'position', v_leg.position,
                                 'forced_market', v_leg.forced_market, 'category', v_leg.category, 'is_regen', v_regen);
    if v_mode ->> 'mode' is null then
      v_legs := v_legs || jsonb_build_array(v_item || jsonb_build_object('status', 'excluded', 'reason', v_mode ->> 'reason', 'base', 0));
      continue;
    end if;
    -- Délai entre deux générations d'un même match (anti-rafale).
    select max(vl.created_at) into v_last from public.combo_version_legs vl
     where vl.combo_id = p_combo_id and vl.fixture_id = v_leg.fixture_id and vl.status in ('pending', 'succeeded');
    v_cooldown := case when v_mode ->> 'mode' = 'live' then v_set.regen_cooldown_live_s else v_set.regen_cooldown_prematch_s end;
    if v_last is not null and v_last > now() - make_interval(secs => v_cooldown) then
      v_wait := greatest(v_wait, ceil(extract(epoch from (v_last + make_interval(secs => v_cooldown) - now())))::integer);
    end if;
    v_item := v_item || jsonb_build_object('status', 'pending', 'mode', v_mode ->> 'mode',
      'base', (case when v_regen then v_set.regen_leg_cost else v_set.prematch_leg_cost end)
              + (case when v_mode ->> 'mode' = 'live' then v_set.live_surcharge else 0 end));
    v_legs := v_legs || jsonb_build_array(v_item);
  end loop;

  if v_wait > 0 then
    return jsonb_build_object('ok', false, 'code', 'COOLDOWN', 'retry_after', v_wait,
      'message', 'Patientez ' || v_wait || ' s avant de régénérer ce match.');
  end if;

  for v_item in select * from jsonb_array_elements(v_legs) loop
    if v_item ->> 'status' = 'pending' then
      v_bases := v_bases || (v_item ->> 'base')::integer;
      v_paid := v_paid + 1;
      v_subtotal := v_subtotal + (v_item ->> 'base')::integer;
    end if;
  end loop;

  if v_paid = 0 then
    return jsonb_build_object('ok', false, 'code', 'NOTHING_TO_GENERATE', 'legs', v_legs,
      'message', 'Aucun match ne peut être analysé : ils sont terminés ou verrouillés.');
  end if;
  if v_kind = 'full' and v_paid < v_set.min_legs then
    return jsonb_build_object('ok', false, 'code', 'MIN_LEGS', 'legs', v_legs, 'min_legs', v_set.min_legs,
      'message', 'Un combiné compte au moins ' || v_set.min_legs || ' matchs analysables.');
  end if;
  if v_paid > v_set.max_legs then
    return jsonb_build_object('ok', false, 'code', 'MAX_LEGS', 'max_legs', v_set.max_legs,
      'message', 'Un combiné compte au plus ' || v_set.max_legs || ' matchs.');
  end if;

  v_pct := private.combo_discount_pct(v_set.discounts, v_paid);
  v_prices := public.combo_allocate_prices(v_bases, v_pct);
  v_item := '[]'::jsonb;
  for i in 0 .. jsonb_array_length(v_legs) - 1 loop
    if v_legs -> i ->> 'status' = 'pending' then
      j := j + 1;
      v_item := v_item || jsonb_build_array((v_legs -> i) || jsonb_build_object('price', v_prices[j]));
    else
      v_item := v_item || jsonb_build_array((v_legs -> i) || jsonb_build_object('price', 0));
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'kind', v_kind, 'legs', v_item, 'subtotal', v_subtotal,
    'discount_pct', v_pct, 'total', (select coalesce(sum(p), 0) from unnest(v_prices) p));
end;
$$;
revoke all on function private.combo_plan(uuid, uuid, bigint[]) from public, anon, authenticated;

-- Attribution d'un lot à chaque match : Illimité d'abord (dans ses limites quotidiennes),
-- sinon le pack qui couvre la catégorie, a assez de crédits et expire le plus tôt.
-- p_commit = true : débite les packs (appelé sous le verrou du portefeuille).
-- Refus : exception P0001 « DAILY_LIMIT » ou « NO_LOT:<catégorie> ».
create or replace function private.combo_assign_lots(p_user uuid, p_legs jsonb, p_commit boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_sub          public.subscriptions;
  v_lot          public.subscriptions;
  v_leg          jsonb;
  v_out          jsonb := '[]'::jsonb;
  v_used         jsonb := '{}'::jsonb;
  v_legs_today   integer := 0;
  v_regens_today integer := 0;
  v_add_legs     integer := 0;
  v_add_regens   integer := 0;
  v_price        integer;
  v_cat          text;
  v_regen        boolean;
  v_found        boolean;
  v_sub_blocked  boolean;
  v_key          text;
begin
  select s.* into v_sub from public.subscriptions s
   where s.user_id = p_user and s.kind = 'subscription' and s.starts_at <= now() and s.ends_at > now()
   order by s.ends_at asc limit 1;
  if v_sub.id is not null then
    select count(*) filter (where not l.is_regen), count(*) filter (where l.is_regen)
      into v_legs_today, v_regens_today
      from public.combo_version_legs l
     where l.user_id = p_user and l.via = 'subscription' and l.refunded_at is null
       and l.status <> 'failed' and l.created_at > now() - interval '1 day';
  end if;

  for v_leg in select * from jsonb_array_elements(p_legs) loop
    if v_leg ->> 'status' <> 'pending' then
      v_out := v_out || jsonb_build_array(v_leg || jsonb_build_object('via', null, 'credits', 0));
      continue;
    end if;
    v_price := (v_leg ->> 'price')::integer;
    v_cat := v_leg ->> 'category';
    v_regen := (v_leg ->> 'is_regen')::boolean;
    v_found := false;
    v_sub_blocked := false;

    if v_sub.id is not null and v_cat = any (v_sub.categories) then
      if v_regen and (v_sub.combo_daily_regens is null or v_regens_today + v_add_regens < v_sub.combo_daily_regens) then
        v_add_regens := v_add_regens + 1;
        v_found := true;
      elsif not v_regen and (v_sub.combo_daily_legs is null or v_legs_today + v_add_legs < v_sub.combo_daily_legs) then
        v_add_legs := v_add_legs + 1;
        v_found := true;
      else
        v_sub_blocked := true;
      end if;
      if v_found then
        v_out := v_out || jsonb_build_array(v_leg || jsonb_build_object(
          'via', 'subscription', 'subscription_id', v_sub.id, 'ai_level', v_sub.ai_level,
          'plan_code', v_sub.plan_code, 'credits', 0));
        continue;
      end if;
    end if;

    for v_lot in
      select s.* from public.subscriptions s
       where s.user_id = p_user and s.kind = 'pack' and s.starts_at <= now() and s.ends_at > now()
         and v_cat = any (s.categories) and s.quota_total is not null
       order by s.ends_at asc, private.level_rank(s.ai_level) asc, s.created_at asc
    loop
      if v_lot.quota_total - v_lot.quota_used - coalesce((v_used ->> v_lot.id::text)::integer, 0) >= v_price then
        v_used := jsonb_set(v_used, array[v_lot.id::text], to_jsonb(coalesce((v_used ->> v_lot.id::text)::integer, 0) + v_price));
        v_out := v_out || jsonb_build_array(v_leg || jsonb_build_object(
          'via', 'pack', 'subscription_id', v_lot.id, 'ai_level', v_lot.ai_level,
          'plan_code', v_lot.plan_code, 'credits', v_price));
        v_found := true;
        exit;
      end if;
    end loop;

    if not v_found then
      if v_sub_blocked then
        raise exception using errcode = 'P0001', message = 'DAILY_LIMIT:' || case when v_regen then 'regen' else 'legs' end;
      end if;
      raise exception using errcode = 'P0001', message = 'NO_LOT:' || v_cat;
    end if;
  end loop;

  if p_commit then
    for v_key in select jsonb_object_keys(v_used) loop
      update public.subscriptions s set quota_used = s.quota_used + (v_used ->> v_key)::integer
       where s.id = v_key::uuid and s.quota_total - s.quota_used >= (v_used ->> v_key)::integer;
      if not found then
        raise exception using errcode = 'P0001', message = 'NO_LOT:classic';
      end if;
    end loop;
  end if;
  return v_out;
end;
$$;
revoke all on function private.combo_assign_lots(uuid, jsonb, boolean) from public, anon, authenticated;

-- Traduction d'un refus d'attribution en message utilisateur (avec offre).
create or replace function private.combo_lot_refusal(p_user uuid, p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_refusal jsonb;
begin
  if p_code like 'DAILY_LIMIT:%' then
    return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT',
      'offer', 'pay_with_credits',
      'message', case when p_code = 'DAILY_LIMIT:regen'
        then 'Limite quotidienne de régénérations de votre abonnement atteinte : achetez un pack de crédits pour continuer, ou réessayez demain.'
        else 'Limite quotidienne de matchs combinés de votre abonnement atteinte : achetez un pack de crédits pour continuer, ou réessayez demain.' end);
  end if;
  v_refusal := private.lot_refusal(p_user, split_part(p_code, ':', 2), false);
  return v_refusal || jsonb_build_object('offer', case v_refusal ->> 'code'
    when 'QUOTA_EXHAUSTED' then 'buy_pack'
    when 'PLAN_REQUIRED' then 'upgrade'
    else 'buy_pack' end);
end;
$$;
revoke all on function private.combo_lot_refusal(uuid, text) from public, anon, authenticated;

-- Garde commune des fonctions appelées par l'utilisateur.
create or replace function private.combo_user_guard(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when p_user is null then jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour utiliser le Combiné.')
    when exists (select 1 from public.profiles p where p.id = p_user and p.is_banned)
      then jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Votre compte est suspendu.')
    when (private.setting('maintenance_mode', 'false') #>> '{}')::boolean
      then jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Le Combiné est momentanément suspendu (maintenance).')
    else null
  end;
$$;
revoke all on function private.combo_user_guard(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Devis (aucun débit) et lancement d'une version (débit tout ou rien)
-- ---------------------------------------------------------------------------
create or replace function public.get_combo_quote(p_combo_id uuid, p_fixture_ids bigint[] default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_guard    jsonb := private.combo_user_guard((select auth.uid()));
  v_plan     jsonb;
  v_assigned jsonb;
  v_credits  integer := 0;
  v_vias     text[];
  v_sub      public.subscriptions;
  v_used_legs integer := 0;
  v_used_regens integer := 0;
  v_balance  jsonb;
begin
  if v_guard is not null then
    return v_guard;
  end if;
  v_plan := private.combo_plan(v_user, p_combo_id, p_fixture_ids);

  -- Solde affiché dans tous les cas (crédits des packs valables, limites Illimité restantes).
  select s.* into v_sub from public.subscriptions s
   where s.user_id = v_user and s.kind = 'subscription' and s.starts_at <= now() and s.ends_at > now()
   order by s.ends_at asc limit 1;
  if v_sub.id is not null then
    select count(*) filter (where not l.is_regen), count(*) filter (where l.is_regen) into v_used_legs, v_used_regens
      from public.combo_version_legs l
     where l.user_id = v_user and l.via = 'subscription' and l.refunded_at is null
       and l.status <> 'failed' and l.created_at > now() - interval '1 day';
  end if;
  v_balance := jsonb_build_object(
    'pack_credits', (select coalesce(sum(s.quota_total - s.quota_used), 0) from public.subscriptions s
                      where s.user_id = v_user and s.kind = 'pack' and s.starts_at <= now() and s.ends_at > now()),
    'subscription', case when v_sub.id is null then null else jsonb_build_object(
      'plan_code', v_sub.plan_code,
      'legs_left', case when v_sub.combo_daily_legs is null then null else greatest(v_sub.combo_daily_legs - v_used_legs, 0) end,
      'regens_left', case when v_sub.combo_daily_regens is null then null else greatest(v_sub.combo_daily_regens - v_used_regens, 0) end) end);

  if not (v_plan ->> 'ok')::boolean then
    return v_plan || jsonb_build_object('balance', v_balance);
  end if;
  begin
    v_assigned := private.combo_assign_lots(v_user, v_plan -> 'legs', false);
  exception when sqlstate 'P0001' then
    return private.combo_lot_refusal(v_user, sqlerrm) || jsonb_build_object('balance', v_balance, 'legs', v_plan -> 'legs',
      'total', v_plan -> 'total', 'subtotal', v_plan -> 'subtotal', 'discount_pct', v_plan -> 'discount_pct');
  end;
  select coalesce(sum((l ->> 'credits')::integer), 0), array_agg(distinct l ->> 'via') filter (where l ->> 'via' is not null)
    into v_credits, v_vias
    from jsonb_array_elements(v_assigned) l;
  return jsonb_build_object('ok', true, 'kind', v_plan -> 'kind', 'legs', v_assigned,
    'subtotal', v_plan -> 'subtotal', 'discount_pct', v_plan -> 'discount_pct', 'total', v_plan -> 'total',
    'credits', v_credits,
    'via', case when cardinality(v_vias) > 1 then 'mixed' else v_vias[1] end,
    'balance', v_balance);
end;
$$;
revoke all on function public.get_combo_quote(uuid, bigint[]) from public, anon;
grant execute on function public.get_combo_quote(uuid, bigint[]) to authenticated;

create or replace function public.start_combo_version(p_combo_id uuid, p_fixture_ids bigint[], p_idempotency_key uuid, p_expected_credits integer)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_guard    jsonb := private.combo_user_guard((select auth.uid()));
  v_existing public.combo_versions;
  v_plan     jsonb;
  v_assigned jsonb;
  v_credits  integer;
  v_version  uuid;
  v_no       integer;
  v_leg      jsonb;
  v_legs     jsonb := '[]'::jsonb;
  v_leg_id   uuid;
  v_refusal  jsonb;
begin
  if v_guard is not null then
    return v_guard;
  end if;
  if p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Demande invalide.');
  end if;

  -- Verrou du portefeuille : sérialise tous les débits de l'utilisateur.
  perform 1 from public.wallets w where w.user_id = v_user for update;

  select * into v_existing from public.combo_versions v where v.user_id = v_user and v.idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return jsonb_build_object('ok', true, 'version_id', v_existing.id, 'existing', true,
      'credits', v_existing.credits_charged, 'status', v_existing.status);
  end if;

  v_plan := private.combo_plan(v_user, p_combo_id, p_fixture_ids);
  if not (v_plan ->> 'ok')::boolean then
    return v_plan;
  end if;

  begin
    v_assigned := private.combo_assign_lots(v_user, v_plan -> 'legs', true);
    select coalesce(sum((l ->> 'credits')::integer), 0) into v_credits from jsonb_array_elements(v_assigned) l;
    if p_expected_credits is distinct from v_credits then
      raise exception using errcode = 'P0001', message = 'PRICE_CHANGED';
    end if;

    select coalesce(max(v.version_no), 0) + 1 into v_no from public.combo_versions v where v.combo_id = p_combo_id;
    insert into public.combo_versions (combo_id, user_id, version_no, kind, idempotency_key, subtotal, discount_pct, credits_charged)
    values (p_combo_id, v_user, v_no, v_plan ->> 'kind', p_idempotency_key,
            (v_plan ->> 'subtotal')::integer, (v_plan ->> 'discount_pct')::integer, v_credits)
    returning id into v_version;

    for v_leg in select * from jsonb_array_elements(v_assigned) loop
      insert into public.combo_version_legs (version_id, combo_id, user_id, fixture_id, position, mode, status,
                                             forced_market, category, is_regen, subscription_id, via, ai_level,
                                             credits_charged, error)
      values (v_version, p_combo_id, v_user, (v_leg ->> 'fixture_id')::bigint, coalesce((v_leg ->> 'position')::integer, 0),
              coalesce(v_leg ->> 'mode', 'prematch'), v_leg ->> 'status', v_leg ->> 'forced_market', v_leg ->> 'category',
              coalesce((v_leg ->> 'is_regen')::boolean, false), (v_leg ->> 'subscription_id')::uuid, v_leg ->> 'via',
              v_leg ->> 'ai_level', coalesce((v_leg ->> 'credits')::integer, 0), v_leg ->> 'reason')
      returning id into v_leg_id;
      v_legs := v_legs || jsonb_build_array(jsonb_build_object(
        'id', v_leg_id, 'fixture_id', (v_leg ->> 'fixture_id')::bigint, 'mode', v_leg ->> 'mode',
        'status', v_leg ->> 'status', 'reason', v_leg ->> 'reason', 'forced_market', v_leg ->> 'forced_market',
        'ai_level', v_leg ->> 'ai_level', 'credits', coalesce((v_leg ->> 'credits')::integer, 0)));
    end loop;
  exception when sqlstate 'P0001' then
    -- Tout est annulé (sous-transaction) : aucun débit.
    if sqlerrm = 'PRICE_CHANGED' then
      return jsonb_build_object('ok', false, 'code', 'PRICE_CHANGED',
        'message', 'Le coût a changé depuis votre confirmation : vérifiez le nouveau montant.');
    end if;
    if sqlerrm like 'DAILY_LIMIT:%' or sqlerrm like 'NO_LOT:%' then
      return private.combo_lot_refusal(v_user, sqlerrm);
    end if;
    raise;
  end;

  return jsonb_build_object('ok', true, 'version_id', v_version, 'version_no', v_no, 'existing', false,
    'credits', v_credits, 'legs', v_legs);
end;
$$;
revoke all on function public.start_combo_version(uuid, bigint[], uuid, integer) from public, anon;
grant execute on function public.start_combo_version(uuid, bigint[], uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Moteur (service_role) : résultat, échec, fin de version
-- ---------------------------------------------------------------------------

-- Rend au lot d'origine les crédits d'un match (une seule fois ; lot encore valable).
create or replace function private.combo_refund_leg(p_leg_id uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_leg public.combo_version_legs;
begin
  select * into v_leg from public.combo_version_legs l where l.id = p_leg_id for update;
  if v_leg.id is null or v_leg.refunded_at is not null then
    return 0;
  end if;
  if v_leg.via = 'pack' and v_leg.credits_charged > 0 and v_leg.subscription_id is not null then
    update public.subscriptions s set quota_used = greatest(s.quota_used - v_leg.credits_charged, 0)
     where s.id = v_leg.subscription_id and s.quota_total is not null and s.ends_at > now();
  end if;
  update public.combo_version_legs set refunded_at = now() where id = p_leg_id;
  update public.combo_versions v set credits_refunded = v.credits_refunded + v_leg.credits_charged where v.id = v_leg.version_id;
  return v_leg.credits_charged;
end;
$$;
revoke all on function private.combo_refund_leg(uuid) from public, anon, authenticated;

create or replace function public.fail_combo_leg(p_leg_id uuid, p_error text, p_status text default 'failed', p_metrics jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_leg      public.combo_version_legs;
  v_refunded integer;
begin
  if p_status not in ('failed', 'excluded') then
    raise exception 'Statut invalide %', p_status using errcode = '22023';
  end if;
  select * into v_leg from public.combo_version_legs l where l.id = p_leg_id for update;
  if v_leg.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_leg.status <> 'pending' then
    return jsonb_build_object('ok', true, 'status', v_leg.status, 'already', true);
  end if;
  update public.combo_version_legs set
    status = p_status,
    error = left(coalesce(p_error, 'ERROR'), 300),
    latency_ms = (p_metrics ->> 'latency_ms')::integer,
    retries = (p_metrics ->> 'retries')::smallint,
    tokens_in = (p_metrics ->> 'tokens_in')::integer,
    tokens_out = (p_metrics ->> 'tokens_out')::integer,
    cost_usd = (p_metrics ->> 'cost_usd')::numeric
   where id = p_leg_id;
  v_refunded := private.combo_refund_leg(p_leg_id);
  return jsonb_build_object('ok', true, 'status', p_status, 'refunded', v_refunded);
end;
$$;
revoke all on function public.fail_combo_leg(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.fail_combo_leg(uuid, text, text, jsonb) to service_role;

-- Enregistre le pronostic d'un match. Refus (et remboursement) si le match a commencé
-- (avant-match) ou s'est terminé ; « LIVE_CHANGED » (sans rien écrire) si un événement
-- est survenu pendant la génération d'un match en direct.
create or replace function public.complete_combo_leg(p_leg_id uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_leg     public.combo_version_legs;
  v_mode    jsonb;
  v_reason  text;
  v_alt     jsonb := p_result -> 'alternative';
begin
  select * into v_leg from public.combo_version_legs l where l.id = p_leg_id for update;
  if v_leg.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_leg.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'NOT_PENDING', 'status', v_leg.status);
  end if;

  v_mode := private.combo_leg_mode(v_leg.fixture_id);
  if v_mode ->> 'mode' is distinct from v_leg.mode then
    v_reason := case when v_mode ->> 'mode' = 'live' then 'STARTED' else coalesce(v_mode ->> 'reason', 'LOCKED') end;
    perform public.fail_combo_leg(p_leg_id, v_reason, 'excluded', p_result -> 'metrics');
    return jsonb_build_object('ok', false, 'code', 'EXCLUDED', 'reason', v_reason);
  end if;
  if v_leg.mode = 'live'
     and (p_result -> 'data_snapshot' ->> 'event_version')::integer is distinct from (v_mode ->> 'event_version')::integer then
    return jsonb_build_object('ok', false, 'code', 'LIVE_CHANGED', 'event_version', (v_mode ->> 'event_version')::integer);
  end if;

  if v_alt is not null and (jsonb_typeof(v_alt) <> 'object' or length(v_alt::text) > 600) then
    v_alt := null;
  end if;
  update public.combo_version_legs set
    status = 'succeeded',
    market = p_result ->> 'market',
    selection = p_result ->> 'selection',
    selection_label = p_result ->> 'selection_label',
    probability = (p_result ->> 'probability')::smallint,
    confidence = (p_result ->> 'confidence')::smallint,
    risk = p_result ->> 'risk',
    reasoning = case when v_leg.ai_level = 'essential' then private.short_reasoning(p_result ->> 'reasoning')
                     else p_result ->> 'reasoning' end,
    alternative = v_alt,
    data_snapshot = p_result -> 'data_snapshot',
    latency_ms = (p_result -> 'metrics' ->> 'latency_ms')::integer,
    cache_hit = (p_result -> 'metrics' ->> 'cache_hit')::boolean,
    retries = (p_result -> 'metrics' ->> 'retries')::smallint,
    tokens_in = (p_result -> 'metrics' ->> 'tokens_in')::integer,
    tokens_out = (p_result -> 'metrics' ->> 'tokens_out')::integer,
    cost_usd = (p_result -> 'metrics' ->> 'cost_usd')::numeric
   where id = p_leg_id;
  return jsonb_build_object('ok', true, 'status', 'succeeded');
end;
$$;
revoke all on function public.complete_combo_leg(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.complete_combo_leg(uuid, jsonb) to service_role;

-- Fin d'une version : matchs encore en attente = échec remboursé ; statut global ;
-- analyse globale et métriques.
create or replace function public.finish_combo_version(p_version_id uuid, p_summary jsonb, p_metrics jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_version public.combo_versions;
  v_leg     uuid;
  v_ok      integer;
  v_total   integer;
  v_status  text;
begin
  select * into v_version from public.combo_versions v where v.id = p_version_id for update;
  if v_version.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_version.status <> 'running' then
    return jsonb_build_object('ok', true, 'status', v_version.status, 'already', true);
  end if;
  for v_leg in select l.id from public.combo_version_legs l where l.version_id = p_version_id and l.status = 'pending' loop
    perform public.fail_combo_leg(v_leg, 'TIMEOUT', 'failed', '{}'::jsonb);
  end loop;
  select count(*) filter (where l.status = 'succeeded'), count(*) filter (where l.status <> 'excluded')
    into v_ok, v_total
    from public.combo_version_legs l where l.version_id = p_version_id;
  v_status := case when v_ok = 0 then 'failed' when v_ok = v_total then 'succeeded' else 'partial' end;
  update public.combo_versions set
    status = v_status,
    summary = case when v_ok > 0 and jsonb_typeof(p_summary) = 'object' then p_summary end,
    latency_ms = (p_metrics ->> 'latency_ms')::integer,
    first_leg_ms = (p_metrics ->> 'first_leg_ms')::integer,
    tokens_in = (p_metrics ->> 'tokens_in')::integer,
    tokens_out = (p_metrics ->> 'tokens_out')::integer,
    cost_usd = (p_metrics ->> 'cost_usd')::numeric,
    cache_hits = (p_metrics ->> 'cache_hits')::integer,
    finished_at = now()
   where id = p_version_id;
  select * into v_version from public.combo_versions v where v.id = p_version_id;
  return jsonb_build_object('ok', true, 'status', v_status, 'credits_refunded', v_version.credits_refunded);
end;
$$;
revoke all on function public.finish_combo_version(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.finish_combo_version(uuid, jsonb, jsonb) to service_role;

-- Versions bloquées (fonction interrompue) : terminées et remboursées après 5 minutes.
create or replace function public.expire_stale_combo_versions()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in select v.id from public.combo_versions v
               where v.status = 'running' and v.created_at < now() - interval '5 minutes' loop
    perform public.finish_combo_version(v_id, null, '{}'::jsonb);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.expire_stale_combo_versions() from public, anon, authenticated;
grant execute on function public.expire_stale_combo_versions() to service_role;

-- ---------------------------------------------------------------------------
-- 7. Cache partagé + déduplication (service_role)
-- ---------------------------------------------------------------------------
-- Renvoie { state: 'hit', output } si une analyse identique est prête,
-- { state: 'busy' } si une génération identique est en cours (moins de p_pending_s),
-- sinon réserve la clé : { state: 'claimed' }.
create or replace function public.claim_combo_cache(p_key text, p_fixture_id bigint, p_pending_s integer default 40)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.combo_leg_cache;
begin
  delete from public.combo_leg_cache c where c.expires_at < now() - interval '1 hour';
  select * into v_row from public.combo_leg_cache c where c.cache_key = p_key for update;
  if v_row.cache_key is not null then
    if v_row.status = 'ready' and v_row.expires_at > now() then
      return jsonb_build_object('state', 'hit', 'output', v_row.output);
    end if;
    if v_row.status = 'pending' and v_row.claimed_at > now() - make_interval(secs => p_pending_s) then
      return jsonb_build_object('state', 'busy');
    end if;
    update public.combo_leg_cache set status = 'pending', output = null, claimed_at = now(),
           expires_at = now() + make_interval(secs => p_pending_s)
     where cache_key = p_key;
    return jsonb_build_object('state', 'claimed');
  end if;
  insert into public.combo_leg_cache (cache_key, fixture_id, status, claimed_at, expires_at)
  values (p_key, p_fixture_id, 'pending', now(), now() + make_interval(secs => p_pending_s))
  on conflict (cache_key) do nothing;
  if not found then
    return jsonb_build_object('state', 'busy');
  end if;
  return jsonb_build_object('state', 'claimed');
end;
$$;
revoke all on function public.claim_combo_cache(text, bigint, integer) from public, anon, authenticated;
grant execute on function public.claim_combo_cache(text, bigint, integer) to service_role;

create or replace function public.fill_combo_cache(p_key text, p_output jsonb, p_ttl_s integer)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.combo_leg_cache set status = 'ready', output = p_output,
         expires_at = now() + make_interval(secs => greatest(p_ttl_s, 0))
   where cache_key = p_key;
$$;
revoke all on function public.fill_combo_cache(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.fill_combo_cache(text, jsonb, integer) to service_role;

create or replace function public.release_combo_cache(p_key text)
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.combo_leg_cache where cache_key = p_key and status = 'pending';
$$;
revoke all on function public.release_combo_cache(text) from public, anon, authenticated;
grant execute on function public.release_combo_cache(text) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Gestion du combiné par l'utilisateur (identifiants seulement)
-- ---------------------------------------------------------------------------
create or replace function public.create_combo(p_title text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_guard jsonb := private.combo_user_guard((select auth.uid()));
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_id    uuid;
begin
  if v_guard is not null then
    return v_guard;
  end if;
  if not (select s.is_enabled from public.combo_settings s where s.id) then
    return jsonb_build_object('ok', false, 'code', 'DISABLED', 'message', 'Le Combiné est momentanément indisponible.');
  end if;
  if v_title is not null and char_length(v_title) > 80 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Titre trop long (80 caractères au plus).');
  end if;
  if (select count(*) from public.combos c where c.user_id = v_user and c.status = 'active') >= 30 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY', 'message', 'Archivez un combiné avant d''en créer un nouveau (30 actifs au plus).');
  end if;
  insert into public.combos (user_id, title) values (v_user, coalesce(v_title, 'Mon combiné')) returning id into v_id;
  return jsonb_build_object('ok', true, 'combo_id', v_id);
end;
$$;
revoke all on function public.create_combo(text) from public, anon;
grant execute on function public.create_combo(text) to authenticated;

create or replace function public.add_combo_leg(p_combo_id uuid, p_fixture_id bigint, p_forced_market text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_guard  jsonb := private.combo_user_guard((select auth.uid()));
  v_combo  public.combos;
  v_max    integer;
  v_count  integer;
  v_mode   jsonb;
  v_teams  bigint[];
  v_market text := nullif(btrim(coalesce(p_forced_market, '')), '');
begin
  if v_guard is not null then
    return v_guard;
  end if;
  select * into v_combo from public.combos c where c.id = p_combo_id for update;
  if v_combo.id is null or v_combo.user_id <> v_user then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Combiné introuvable.');
  end if;
  if v_combo.status <> 'active' then
    return jsonb_build_object('ok', false, 'code', 'ARCHIVED', 'message', 'Ce combiné est archivé.');
  end if;
  if exists (select 1 from public.combo_legs l where l.combo_id = p_combo_id and l.fixture_id = p_fixture_id) then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_IN', 'message', 'Ce match est déjà dans le combiné.');
  end if;
  select s.max_legs into v_max from public.combo_settings s where s.id;
  select count(*) into v_count from public.combo_legs l where l.combo_id = p_combo_id;
  if v_count >= v_max then
    return jsonb_build_object('ok', false, 'code', 'MAX_LEGS', 'message', 'Un combiné compte au plus ' || v_max || ' matchs.');
  end if;
  v_mode := private.combo_leg_mode(p_fixture_id);
  if v_mode ->> 'mode' is null then
    return jsonb_build_object('ok', false, 'code', 'LEG_' || (v_mode ->> 'reason'),
      'message', case v_mode ->> 'reason'
        when 'FINISHED' then 'Ce match est terminé.'
        when 'HIDDEN' then 'Match introuvable.'
        else 'Ce match ne peut pas être ajouté pour le moment.' end);
  end if;
  -- Une même équipe ne peut pas figurer deux fois (résultats corrélés).
  select array[f.home_team_id, f.away_team_id] into v_teams from public.fixtures f where f.id = p_fixture_id;
  if exists (select 1 from public.combo_legs l join public.fixtures f on f.id = l.fixture_id
              where l.combo_id = p_combo_id and (f.home_team_id = any (v_teams) or f.away_team_id = any (v_teams))) then
    return jsonb_build_object('ok', false, 'code', 'SAME_TEAM', 'message', 'Une équipe de ce match figure déjà dans le combiné.');
  end if;
  if v_market is not null and not exists (select 1 from public.markets m where m.code = v_market and m.is_active) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_MARKET', 'message', 'Marché inconnu.');
  end if;
  insert into public.combo_legs (combo_id, user_id, fixture_id, forced_market, position)
  values (p_combo_id, v_user, p_fixture_id, v_market,
          coalesce((select max(l.position) + 1 from public.combo_legs l where l.combo_id = p_combo_id), 0));
  update public.combos set updated_at = now() where id = p_combo_id;
  return jsonb_build_object('ok', true, 'legs', v_count + 1, 'mode', v_mode ->> 'mode');
end;
$$;
revoke all on function public.add_combo_leg(uuid, bigint, text) from public, anon;
grant execute on function public.add_combo_leg(uuid, bigint, text) to authenticated;

create or replace function public.remove_combo_leg(p_combo_id uuid, p_fixture_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_guard jsonb := private.combo_user_guard((select auth.uid()));
begin
  if v_guard is not null then
    return v_guard;
  end if;
  delete from public.combo_legs l
   using public.combos c
   where c.id = l.combo_id and c.id = p_combo_id and c.user_id = v_user and c.status = 'active' and l.fixture_id = p_fixture_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Match introuvable dans ce combiné.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.remove_combo_leg(uuid, bigint) from public, anon;
grant execute on function public.remove_combo_leg(uuid, bigint) to authenticated;

create or replace function public.set_combo_leg_market(p_combo_id uuid, p_fixture_id bigint, p_market text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_guard  jsonb := private.combo_user_guard((select auth.uid()));
  v_market text := nullif(btrim(coalesce(p_market, '')), '');
begin
  if v_guard is not null then
    return v_guard;
  end if;
  if v_market is not null and not exists (select 1 from public.markets m where m.code = v_market and m.is_active) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_MARKET', 'message', 'Marché inconnu.');
  end if;
  update public.combo_legs l set forced_market = v_market
    from public.combos c
   where c.id = l.combo_id and c.id = p_combo_id and c.user_id = v_user and c.status = 'active' and l.fixture_id = p_fixture_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Match introuvable dans ce combiné.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.set_combo_leg_market(uuid, bigint, text) from public, anon;
grant execute on function public.set_combo_leg_market(uuid, bigint, text) to authenticated;

create or replace function public.archive_combo(p_combo_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_guard jsonb := private.combo_user_guard((select auth.uid()));
begin
  if v_guard is not null then
    return v_guard;
  end if;
  update public.combos set status = 'archived' where id = p_combo_id and user_id = v_user and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Combiné introuvable.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.archive_combo(uuid) from public, anon;
grant execute on function public.archive_combo(uuid) to authenticated;
