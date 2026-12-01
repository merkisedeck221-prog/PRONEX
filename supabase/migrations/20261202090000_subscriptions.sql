-- ============================================================================
-- Abonnements PRONEX IA (décision du porteur du 01/12/2026)
--
-- 4 formules de 30 jours remplacent les packs de crédits :
--   STARTER 2 000 F (Essentiel), STANDARD 3 500 F (Intermédiaire),
--   PREMIUM 5 000 F (Avancé), ILLIMITÉ 7 000 F (Expert).
-- Choix appliqués (modifiables depuis l'administration, sans code) :
--   * quota mensuel de pronostics inclus pour STARTER / STANDARD / PREMIUM,
--     aucun quota pour ILLIMITÉ (limite anti-abus quotidienne seulement) ;
--   * UNE analyse IA complète par match, affichée plus ou moins en détail
--     selon le niveau de la formule (aucune analyse en double, coût maîtrisé) ;
--   * catégories : Classiques / Premium / VIP (colonne markets.category).
-- Tout est contrôlé ici, côté serveur : l'interface n'affiche que ce que ces
-- fonctions renvoient.
-- Les packs, crédits et le grand livre existants sont conservés (historique,
-- soldes déjà acquis utilisables).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Catégories de marchés
-- ---------------------------------------------------------------------------
alter table public.markets add column if not exists category text not null default 'classic';
alter table public.markets drop constraint if exists markets_category_check;
alter table public.markets add constraint markets_category_check check (category in ('classic', 'premium', 'vip'));

update public.markets set category = 'classic'
 where code in ('MATCH_RESULT', 'DOUBLE_CHANCE', 'BTTS', 'OVER_UNDER_1_5', 'OVER_UNDER_2_5', 'OVER_UNDER_3_5');
update public.markets set category = 'premium'
 where code in ('EXACT_SCORE', 'HT_RESULT', 'HT_FT', 'HANDICAP', 'CORNERS_OVER_UNDER_9_5', 'CARDS_OVER_UNDER_4_5');
update public.markets set category = 'vip' where code in ('COMBO');

comment on column public.markets.category is
  'Catégorie d''abonnement : classic (Classiques), premium, vip. Le match complet (analyse globale) relève de vip.';

-- ---------------------------------------------------------------------------
-- 2. Formules d'abonnement (configuration centrale)
-- ---------------------------------------------------------------------------
create table if not exists public.subscription_plans (
  code               text        primary key check (code in ('STARTER', 'STANDARD', 'PREMIUM', 'UNLIMITED')),
  name               text        not null check (char_length(name) between 2 and 40),
  price_xof          integer     not null check (price_xof > 0),
  duration_days      integer     not null default 30 check (duration_days between 1 and 366),
  ai_level           text        not null check (ai_level in ('essential', 'intermediate', 'advanced', 'expert')),
  categories         text[]      not null check (categories <@ array['classic', 'premium', 'vip']::text[] and cardinality(categories) >= 1),
  monthly_quota      integer     check (monthly_quota is null or monthly_quota > 0),
  daily_unlock_limit integer     not null default 100 check (daily_unlock_limit between 1 and 1000),
  description        text        check (description is null or char_length(description) <= 300),
  is_active          boolean     not null default true,
  sort_order         integer     not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table public.subscription_plans is
  'Formules d''abonnement : prix, niveau IA, catégories, quota mensuel (null = illimité), limite anti-abus quotidienne. Modifiables par l''administration.';

insert into public.subscription_plans (code, name, price_xof, duration_days, ai_level, categories, monthly_quota, daily_unlock_limit, description, sort_order)
values
  ('STARTER',   'Starter',   2000, 30, 'essential',    array['classic'],                    10, 20,  'Pronostics classiques, analyse essentielle.', 1),
  ('STANDARD',  'Standard',  3500, 30, 'intermediate', array['classic', 'premium'],         17, 30,  'Pronostics classiques et Premium, analyse détaillée.', 2),
  ('PREMIUM',   'Premium',   5000, 30, 'advanced',     array['classic', 'premium', 'vip'],  25, 40,  'Classiques, Premium et VIP, analyse avancée.', 3),
  ('UNLIMITED', 'Illimité',  7000, 30, 'expert',       array['classic', 'premium', 'vip'],  null, 60, 'Toutes les catégories sans quota, analyse experte.', 4)
on conflict (code) do nothing;

alter table public.subscription_plans enable row level security;
revoke all on table public.subscription_plans from anon, authenticated;
grant select on table public.subscription_plans to anon, authenticated;
grant update (name, price_xof, monthly_quota, daily_unlock_limit, description, is_active, sort_order) on table public.subscription_plans to authenticated;

drop policy if exists subscription_plans_select on public.subscription_plans;
create policy subscription_plans_select on public.subscription_plans
  for select to anon, authenticated using (is_active or (select public.is_admin()));
drop policy if exists subscription_plans_update_admin on public.subscription_plans;
create policy subscription_plans_update_admin on public.subscription_plans
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop trigger if exists subscription_plans_set_updated_at on public.subscription_plans;
create trigger subscription_plans_set_updated_at before update on public.subscription_plans
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Abonnements des utilisateurs (conditions figées à l'achat)
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                 uuid        primary key default gen_random_uuid(),
  user_id            uuid        not null references public.profiles (id) on delete cascade,
  plan_code          text        not null references public.subscription_plans (code),
  ai_level           text        not null check (ai_level in ('essential', 'intermediate', 'advanced', 'expert')),
  categories         text[]      not null,
  quota_total        integer     check (quota_total is null or quota_total > 0),
  quota_used         integer     not null default 0 check (quota_used >= 0),
  daily_unlock_limit integer     not null,
  price_xof          integer     not null check (price_xof >= 0),
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  topup_id           uuid        unique references public.topups (id),
  granted_by         uuid        references public.profiles (id),
  grant_reason       text        check (grant_reason is null or char_length(grant_reason) <= 500),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint subscriptions_period check (ends_at > starts_at),
  constraint subscriptions_quota check (quota_total is null or quota_used <= quota_total),
  constraint subscriptions_origin check (topup_id is not null or granted_by is not null)
);

comment on table public.subscriptions is
  'Abonnements (30 jours) : niveau, catégories, quota et limite figés à l''achat. Écrits uniquement par apply_topup / admin_grant_subscription ; quota consommé par unlock_prediction / request_generation.';

create index if not exists subscriptions_user_period_idx on public.subscriptions (user_id, ends_at desc);

alter table public.subscriptions enable row level security;
revoke all on table public.subscriptions from anon, authenticated;
grant select on table public.subscriptions to authenticated;

drop policy if exists subscriptions_select_own_or_admin on public.subscriptions;
create policy subscriptions_select_own_or_admin on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- Le quota ne peut que croître (consommation) ou décroître d'une unité rendue ;
-- les conditions figées à l'achat ne changent jamais.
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
     or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
     or new.topup_id is distinct from old.topup_id or new.granted_by is distinct from old.granted_by then
    raise exception 'Abonnement % : conditions figées, non modifiables', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists subscriptions_protect on public.subscriptions;
create trigger subscriptions_protect before update on public.subscriptions
  for each row execute function private.protect_subscription();

-- ---------------------------------------------------------------------------
-- 4. Liens : déblocages, demandes d'analyse, paiements
-- ---------------------------------------------------------------------------
alter table public.unlocks add column if not exists subscription_id uuid references public.subscriptions (id);
alter table public.unlocks add column if not exists ai_level text;
alter table public.unlocks drop constraint if exists unlocks_ai_level_check;
alter table public.unlocks add constraint unlocks_ai_level_check
  check (ai_level is null or ai_level in ('essential', 'intermediate', 'advanced', 'expert'));
create index if not exists unlocks_subscription_day_idx on public.unlocks (user_id, created_at) where subscription_id is not null;
comment on column public.unlocks.ai_level is
  'Niveau d''analyse accordé par l''abonnement au moment du déblocage ; null = déblocage par crédits (analyse complète).';

alter table public.generation_requests add column if not exists subscription_id uuid references public.subscriptions (id);

alter table public.topups add column if not exists kind text not null default 'credits';
alter table public.topups add column if not exists plan_code text references public.subscription_plans (code);
alter table public.topups drop constraint if exists topups_kind_check;
alter table public.topups add constraint topups_kind_check check (
  (kind = 'credits' and plan_code is null) or (kind = 'subscription' and plan_code is not null and credits = 0)
);
-- Une recharge de crédits garde des crédits > 0 ; un abonnement n'en contient aucun.
alter table public.topups drop constraint if exists topups_credits_check;
alter table public.topups add constraint topups_credits_check check (credits > 0 or kind = 'subscription');

-- Intégrité des recharges (audit financier) : nature et formule figées aussi.
create or replace function private.protect_topup()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.user_id is distinct from old.user_id
     or new.pack_id is distinct from old.pack_id
     or new.credits is distinct from old.credits
     or new.bonus_credits is distinct from old.bonus_credits
     or new.promo_bonus_credits is distinct from old.promo_bonus_credits
     or new.promo_code_id is distinct from old.promo_code_id
     or new.amount_xof is distinct from old.amount_xof
     or new.provider is distinct from old.provider
     or new.kind is distinct from old.kind
     or new.plan_code is distinct from old.plan_code
     or new.created_at is distinct from old.created_at then
    raise exception 'Recharge % : montant, crédits, formule, fournisseur et titulaire ne sont pas modifiables', old.id
      using errcode = 'P0001';
  end if;
  if old.provider_ref is not null and new.provider_ref is distinct from old.provider_ref then
    raise exception 'Recharge % : la référence du fournisseur est déjà fixée', old.id using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'Recharge % : statut final (%) non modifiable', old.id, old.status using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Abonnement actif et règles d'accès (fonctions privées)
-- ---------------------------------------------------------------------------
create or replace function private.active_subscription(p_user uuid)
returns public.subscriptions
language sql
stable
security definer
set search_path to ''
as $$
  select s.* from public.subscriptions s
   where s.user_id = p_user and s.starts_at <= now() and s.ends_at > now()
   order by s.starts_at desc
   limit 1;
$$;

create or replace function private.level_rank(p_level text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select case p_level when 'essential' then 1 when 'intermediate' then 2 when 'advanced' then 3 when 'expert' then 4 else 4 end;
$$;

-- Catégorie d'un déblocage : celle du marché, ou « vip » pour le match complet.
create or replace function private.unlock_category(p_market text)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case when p_market is null then 'vip'
              else (select m.category from public.markets m where m.code = p_market) end;
$$;

-- Niveau d'analyse auquel l'utilisateur voit un marché (ou l'analyse globale si p_market null) :
-- le plus élevé de ses déblocages qui le couvrent ; un déblocage par crédits = analyse complète.
create or replace function private.access_level(p_user uuid, p_fixture_id bigint, p_market text)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case max(case when u.ai_level is null then 4 else private.level_rank(u.ai_level) end)
           when 1 then 'essential' when 2 then 'intermediate' when 3 then 'advanced' when 4 then 'expert' end
    from public.unlocks u
   where p_user is not null and u.user_id = p_user and u.fixture_id = p_fixture_id
     and (u.market_code is null or (p_market is not null and u.market_code = p_market));
$$;

-- Justification courte (niveau Essentiel) : première phrase de la même analyse, sans rien inventer.
create or replace function private.short_reasoning(p_text text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when p_text is null then null
    when position('. ' in p_text) between 1 and 240 then left(p_text, position('. ' in p_text))
    when char_length(p_text) <= 240 then p_text
    else left(p_text, 237) || '…'
  end;
$$;

revoke all on function private.active_subscription(uuid) from public, anon, authenticated;
revoke all on function private.access_level(uuid, bigint, text) from public, anon, authenticated;
revoke all on function private.unlock_category(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Achat d'un abonnement (même circuit de paiement que les recharges)
-- ---------------------------------------------------------------------------
create or replace function public.start_subscription(p_plan_code text, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_plan    record;
  v_pending integer;
  v_methods jsonb;
  v_id      uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour vous abonner.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Les abonnements sont momentanément suspendus (maintenance).');
  end if;
  if p_provider is null or p_provider not in ('mock', 'fedapay', 'kkiapay') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Fournisseur de paiement inconnu.');
  end if;
  v_methods := private.setting('payment_methods', '{}');
  if jsonb_typeof(v_methods -> p_provider) = 'object' and (v_methods -> p_provider ->> 'enabled') = 'false' then
    return jsonb_build_object('ok', false, 'code', 'PAYMENT_DISABLED', 'message', 'Ce moyen de paiement est désactivé.');
  end if;
  select sp.* into v_plan from public.subscription_plans sp where sp.code = p_plan_code and sp.is_active;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Cette formule n''est pas disponible.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('start_topup:' || v_user::text, 0));
  select count(*) into v_pending from public.topups t
   where t.user_id = v_user and t.status = 'pending' and t.created_at > now() - interval '1 hour';
  if v_pending >= 10 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY_PENDING', 'message', 'Trop de paiements en attente. Réessayez plus tard.');
  end if;
  insert into public.topups (user_id, pack_id, credits, bonus_credits, amount_xof, provider, status, promo_code_id, promo_bonus_credits, kind, plan_code)
  values (v_user, null, 0, 0, v_plan.price_xof, p_provider, 'pending', null, 0, 'subscription', v_plan.code)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'topup_id', v_id, 'plan_code', v_plan.code, 'plan_name', v_plan.name,
                            'amount_xof', v_plan.price_xof, 'duration_days', v_plan.duration_days);
end;
$$;

revoke all on function public.start_subscription(text, text) from public, anon;
grant execute on function public.start_subscription(text, text) to authenticated;

-- Création d'un abonnement (paiement confirmé ou geste admin). Il démarre à la fin
-- de l'abonnement en cours éventuel (pas de chevauchement, rien de perdu).
create or replace function private.create_subscription(p_user uuid, p_plan_code text, p_price integer, p_topup_id uuid, p_granted_by uuid, p_reason text)
returns public.subscriptions
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_plan  record;
  v_start timestamptz;
  v_row   public.subscriptions;
begin
  select sp.* into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then
    raise exception 'Formule % inconnue', p_plan_code using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('subscription:' || p_user::text, 0));
  select greatest(now(), coalesce(max(s.ends_at), now())) into v_start
    from public.subscriptions s where s.user_id = p_user and s.ends_at > now();
  insert into public.subscriptions (user_id, plan_code, ai_level, categories, quota_total, daily_unlock_limit, price_xof,
                                    starts_at, ends_at, topup_id, granted_by, grant_reason)
  values (p_user, v_plan.code, v_plan.ai_level, v_plan.categories, v_plan.monthly_quota, v_plan.daily_unlock_limit, p_price,
          v_start, v_start + make_interval(days => v_plan.duration_days), p_topup_id, p_granted_by, p_reason)
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function private.create_subscription(uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;

-- apply_topup : même fonction, avec la branche « abonnement » (aucun crédit, une seule activation).
create or replace function public.apply_topup(p_topup_id uuid, p_status public.topup_status)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_topup   record;
  v_pack    text;
  v_balance integer;
  v_new     integer;
  v_tx_id   bigint;
  v_sub     public.subscriptions;
begin
  if p_status is null or p_status = 'pending' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Statut final attendu : succeeded, failed ou cancelled.');
  end if;
  select t.* into v_topup from public.topups t where t.id = p_topup_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Recharge introuvable.');
  end if;
  if v_topup.status <> 'pending' then
    return jsonb_build_object('ok', true, 'already_processed', true, 'status', v_topup.status, 'topup_id', v_topup.id);
  end if;
  if p_status = 'succeeded' and v_topup.kind = 'subscription' then
    v_sub := private.create_subscription(v_topup.user_id, v_topup.plan_code, v_topup.amount_xof, v_topup.id, null, null);
    update public.topups set status = 'succeeded', completed_at = now() where id = v_topup.id;
    return jsonb_build_object('ok', true, 'already_processed', false, 'status', 'succeeded', 'topup_id', v_topup.id,
                              'credited', 0, 'subscription_id', v_sub.id, 'plan_code', v_sub.plan_code,
                              'starts_at', v_sub.starts_at, 'ends_at', v_sub.ends_at);
  end if;
  if p_status = 'succeeded' then
    select w.balance into v_balance from public.wallets w where w.user_id = v_topup.user_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Portefeuille introuvable.');
    end if;
    v_new := v_balance + v_topup.credits;
    select cp.name into v_pack from public.credit_packs cp where cp.id = v_topup.pack_id;
    update public.wallets set balance = v_new where user_id = v_topup.user_id;
    insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
    values (v_topup.user_id, 'topup', v_topup.credits, v_new, 'topup', v_topup.id::text,
            'Recharge' || coalesce(' : pack ' || v_pack, '') || ' (' || v_topup.credits || ' crédits)')
    returning id into v_tx_id;
    update public.topups set status = 'succeeded', completed_at = now() where id = v_topup.id;
    return jsonb_build_object('ok', true, 'already_processed', false, 'status', 'succeeded', 'topup_id', v_topup.id,
                              'credited', v_topup.credits, 'new_balance', v_new, 'transaction_id', v_tx_id);
  end if;
  update public.topups set status = p_status, completed_at = now() where id = v_topup.id;
  return jsonb_build_object('ok', true, 'already_processed', false, 'status', p_status, 'topup_id', v_topup.id, 'credited', 0);
end;
$function$;

-- Geste administrateur (essai, compensation) : journalisé, réservé aux administrateurs avec code.
create or replace function public.admin_grant_subscription(p_user_id uuid, p_plan_code text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_admin  uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sub    public.subscriptions;
begin
  if not public.is_admin() then return private.forbidden(); end if;
  if char_length(v_reason) < 3 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Un motif est obligatoire.');
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Utilisateur introuvable.');
  end if;
  if not exists (select 1 from public.subscription_plans sp where sp.code = p_plan_code) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Formule inconnue.');
  end if;
  v_sub := private.create_subscription(p_user_id, p_plan_code, 0, null, v_admin, left(v_reason, 500));
  perform private.audit('grant_subscription', 'subscriptions', v_sub.id::text, null,
                        jsonb_build_object('user_id', p_user_id, 'plan_code', p_plan_code, 'starts_at', v_sub.starts_at, 'ends_at', v_sub.ends_at),
                        v_reason);
  return jsonb_build_object('ok', true, 'subscription_id', v_sub.id, 'starts_at', v_sub.starts_at, 'ends_at', v_sub.ends_at);
end;
$$;
revoke all on function public.admin_grant_subscription(uuid, text, text) from public, anon;
grant execute on function public.admin_grant_subscription(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Déblocage : abonnement d'abord (quota / anti-abus), crédits ensuite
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
  v_sub         public.subscriptions;
  v_today       integer;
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
  select w.balance into v_balance from public.wallets w where w.user_id = v_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Portefeuille introuvable.');
  end if;
  if private.has_access(v_user, p_fixture_id, v_market) then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_UNLOCKED', 'message', 'Vous avez déjà débloqué ce pronostic.');
  end if;

  -- Abonnement actif couvrant la catégorie : quota (ou illimité) + limite quotidienne anti-abus.
  select s.* into v_sub from public.subscriptions s
   where s.id = (private.active_subscription(v_user)).id
   for update;
  if v_sub.id is not null and v_category = any (v_sub.categories) then
    select count(*) into v_today from public.unlocks u
     where u.user_id = v_user and u.subscription_id is not null and u.created_at > now() - interval '1 day';
    if v_today >= v_sub.daily_unlock_limit then
      return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT',
        'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.');
    end if;
    if v_sub.quota_total is null or v_sub.quota_used < v_sub.quota_total then
      if v_sub.quota_total is not null then
        update public.subscriptions set quota_used = quota_used + 1 where id = v_sub.id;
      end if;
      begin
        insert into public.unlocks (user_id, fixture_id, market_code, credits_spent, transaction_id, subscription_id, ai_level)
        values (v_user, p_fixture_id, v_market, 0, null, v_sub.id, v_sub.ai_level);
      exception when unique_violation then
        raise exception 'ALREADY_UNLOCKED' using errcode = 'P0001';
      end;
      update public.predictions p set is_locked = true
       where p.fixture_id = p_fixture_id and not p.is_locked and (v_market is null or p.market_code = v_market);
      return jsonb_build_object('ok', true, 'new_balance', v_balance, 'credits_spent', 0, 'market_code', v_market,
        'via', 'subscription', 'plan_code', v_sub.plan_code, 'ai_level', v_sub.ai_level,
        'quota_remaining', case when v_sub.quota_total is null then null else v_sub.quota_total - v_sub.quota_used - 1 end);
    end if;
    -- Quota épuisé : bascule sur les crédits déjà acquis, s'il y en a assez (sinon message ci-dessous).
  end if;

  v_price_json := private.compute_price(v_user, p_fixture_id, v_market);
  if not (v_price_json ->> 'ok')::boolean then
    return v_price_json;
  end if;
  v_price := (v_price_json ->> 'price')::integer;
  if v_balance < v_price then
    if v_sub.id is not null and v_category = any (v_sub.categories) then
      return jsonb_build_object('ok', false, 'code', 'QUOTA_EXHAUSTED',
        'message', 'Vous avez utilisé tous les pronostics inclus dans votre abonnement ce mois-ci.');
    elsif v_sub.id is not null then
      return jsonb_build_object('ok', false, 'code', 'PLAN_REQUIRED',
        'message', 'Ce pronostic n''est pas inclus dans votre formule : passez à une formule supérieure.');
    end if;
    return jsonb_build_object('ok', false, 'code', 'NO_SUBSCRIPTION',
      'message', 'Abonnez-vous pour accéder aux pronostics PRONEX AI.', 'price', v_price, 'balance', v_balance);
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
-- 8. Lecture des pronostics : profondeur selon le niveau, droits de l'abonnement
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
  v_sub         public.subscriptions;
  v_sub_json    jsonb := null;
  v_remaining   integer;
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
    v_sub := private.active_subscription(v_user);
    if v_sub.id is not null then
      v_remaining := case when v_sub.quota_total is null then null else v_sub.quota_total - v_sub.quota_used end;
      v_sub_json := jsonb_build_object('plan_code', v_sub.plan_code, 'ai_level', v_sub.ai_level, 'categories', to_jsonb(v_sub.categories),
                                       'quota_total', v_sub.quota_total, 'quota_remaining', v_remaining, 'ends_at', v_sub.ends_at);
    end if;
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
    -- Après le match (publication) : analyse complète ; sinon le niveau du déblocage.
    v_level := case when v_access then coalesce(private.access_level(v_user, p_fixture_id, v_row.market_code), 'expert') else 'expert' end;
    if v_access and v_reveal then v_level := 'expert'; end if;
    if v_access then v_best := greatest(v_best, private.level_rank(v_level)); end if;
    v_price := private.compute_price(v_user, p_fixture_id, v_row.market_code);
    v_item := jsonb_build_object(
      'code', v_row.market_code,
      'label', v_row.label,
      'category', v_row.category,
      'unlocked', v_access,
      'price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'price')::integer end,
      'purchasable', v_open and not v_access and (v_price ->> 'ok')::boolean,
      'included', v_open and not v_access and v_sub.id is not null and v_row.category = any (v_sub.categories)
                  and (v_remaining is null or v_remaining > 0),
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
  v_bundle_json := jsonb_build_object(
    'unlocked', v_bundle,
    'offered', v_mode in ('per_match', 'both'),
    'price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'price')::integer end,
    'base_price', case when (v_price ->> 'ok')::boolean then (v_price ->> 'base_price')::integer end,
    'purchasable', v_open and not v_bundle and (v_price ->> 'ok')::boolean and jsonb_array_length(v_markets) > 0,
    'included', v_open and not v_bundle and v_sub.id is not null and 'vip' = any (v_sub.categories)
                and (v_remaining is null or v_remaining > 0) and jsonb_array_length(v_markets) > 0
  );
  -- Analyse globale du match : match complet débloqué, match terminé, ou niveau Avancé / Expert.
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
-- 9. Analyse IA à la demande : le quota de l'abonnement remplace la réservation de crédits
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
  v_sub       public.subscriptions;
  v_sub_id    uuid;
  v_today     integer;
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

  -- Abonnement couvrant la catégorie : une unité du quota est réservée (rendue en cas d'échec).
  select s.* into v_sub from public.subscriptions s
   where s.id = (private.active_subscription(v_user)).id
   for update;
  if v_sub.id is not null and v_category = any (v_sub.categories) then
    select count(*) into v_today from public.unlocks u
     where u.user_id = v_user and u.subscription_id is not null and u.created_at > now() - interval '1 day';
    if v_today >= v_sub.daily_unlock_limit then
      return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT', 'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.');
    end if;
    if v_sub.quota_total is null or v_sub.quota_used < v_sub.quota_total then
      if v_sub.quota_total is not null then
        update public.subscriptions set quota_used = quota_used + 1 where id = v_sub.id;
      end if;
      insert into public.generation_requests (id, user_id, fixture_id, market_code, idempotency_key, price, hold_transaction_id, subscription_id)
      values (v_id, v_user, p_fixture_id, v_market, p_idempotency_key, 0, null, v_sub.id);
      return jsonb_build_object('ok', true, 'request_id', v_id, 'status', 'reserved', 'price', 0,
                                'new_balance', v_balance, 'replayed', false, 'via', 'subscription');
    end if;
  end if;

  v_price_j := private.compute_price(v_user, p_fixture_id, v_market);
  if not (v_price_j ->> 'ok')::boolean then
    return v_price_j;
  end if;
  v_price := (v_price_j ->> 'price')::integer;
  if v_balance < v_price then
    if v_sub.id is not null and v_category = any (v_sub.categories) then
      return jsonb_build_object('ok', false, 'code', 'QUOTA_EXHAUSTED', 'message', 'Vous avez utilisé tous les pronostics inclus dans votre abonnement ce mois-ci.');
    elsif v_sub.id is not null then
      return jsonb_build_object('ok', false, 'code', 'PLAN_REQUIRED', 'message', 'Cette analyse n''est pas incluse dans votre formule : passez à une formule supérieure.');
    end if;
    return jsonb_build_object('ok', false, 'code', 'NO_SUBSCRIPTION', 'message', 'Abonnez-vous pour accéder aux analyses PRONEX AI.',
                              'price', v_price, 'balance', v_balance);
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

-- Libération : crédits rendus (inchangé) OU unité de quota rendue.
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
    update public.subscriptions set quota_used = greatest(quota_used - 1, 0)
     where id = v_req.subscription_id and quota_total is not null;
  end if;
  update public.generation_requests
     set status = 'failed', error = left(coalesce(p_error, 'Échec'), 1000), completed_at = now()
   where id = v_req.id;
  return jsonb_build_object('ok', true, 'status', 'failed', 'released', v_req.price,
                            'quota_released', v_req.subscription_id is not null);
end;
$function$;

-- Validation : déblocage au niveau de l'abonnement ; déjà accès → crédits OU quota rendus.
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
      update public.subscriptions set quota_used = greatest(quota_used - 1, 0)
       where id = v_req.subscription_id and quota_total is not null;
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
-- 10. Pilotage : abonnés, usage et coût IA par formule (administration)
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
      select sp.code, sp.name, sp.sort_order,
             (select count(*) from public.subscriptions s where s.plan_code = sp.code and s.starts_at <= now() and s.ends_at > now()) as active,
             (select count(*) from public.subscriptions s where s.plan_code = sp.code) as total,
             (select coalesce(sum(t.amount_xof), 0) from public.topups t
               where t.kind = 'subscription' and t.plan_code = sp.code and t.status = 'succeeded'
                 and t.provider <> 'mock') as revenue_xof,
             (select count(*) from public.unlocks u join public.subscriptions s on s.id = u.subscription_id
               where s.plan_code = sp.code and u.created_at > now() - interval '30 days') as unlocks_30d,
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

-- ---------------------------------------------------------------------------
-- 11. Chiffre d'affaires : les paiements d'abonnement apparaissent sous le nom de la formule
-- ---------------------------------------------------------------------------
create or replace function public.admin_revenue(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_tz    text := 'Africa/Porto-Novo';
  v_start timestamptz;
  v_end   timestamptz;
  v_since timestamptz := public.stats_since();
begin
  if not public.is_admin() then return private.forbidden(); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 731 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Période invalide (2 ans au plus).');
  end if;
  v_start := greatest(p_from::timestamp at time zone v_tz, v_since);
  v_end   := (p_to + 1)::timestamp at time zone v_tz;
  return (
    with paid as (
      select t.*,
             case when t.kind = 'subscription' then 'Abonnement ' || coalesce(sp.name, t.plan_code)
                  else coalesce(cp.name, 'Pack supprimé') end as pack_name
        from public.topups t
        left join public.credit_packs cp on cp.id = t.pack_id
        left join public.subscription_plans sp on sp.code = t.plan_code
       where t.status = 'succeeded' and t.completed_at >= v_start and t.completed_at < v_end
    ), ledger as (
      select * from public.credit_transactions
       where created_at >= v_start and created_at < v_end
    )
    select jsonb_build_object(
      'ok', true,
      'from', p_from, 'to', p_to,
      'stats_since', case when v_since = '-infinity'::timestamptz then null else v_since end,
      'revenue_xof', (select coalesce(sum(amount_xof), 0) from paid),
      'topups', (select count(*) from paid),
      'buyers', (select count(distinct user_id) from paid),
      'credits_sold', (select coalesce(sum(credits), 0) from paid),
      'credits_consumed', (select coalesce(-sum(amount), 0) from ledger where type = 'unlock'),
      'credits_refunded', (select coalesce(sum(amount), 0) from ledger where type = 'refund'),
      'failed_topups', (select count(*) from public.topups where status in ('failed', 'cancelled')
                          and completed_at >= v_start and completed_at < v_end),
      'by_day', coalesce((
        select jsonb_agg(x order by x.day) from (
          select to_char(completed_at at time zone v_tz, 'YYYY-MM-DD') as day,
                 sum(amount_xof) as revenue_xof, count(*) as topups
            from paid group by 1) x), '[]'::jsonb),
      'by_pack', coalesce((
        select jsonb_agg(x order by x.revenue_xof desc) from (
          select pack_name, sum(amount_xof) as revenue_xof, count(*) as topups, sum(credits) as credits
            from paid group by pack_name) x), '[]'::jsonb),
      'by_provider', coalesce((
        select jsonb_agg(x order by x.revenue_xof desc) from (
          select provider, sum(amount_xof) as revenue_xof, count(*) as topups
            from paid group by provider) x), '[]'::jsonb)
    )
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- 12. Match annulé / marché annulé : l'unité de quota consommée est rendue
-- ---------------------------------------------------------------------------
create or replace function private.restore_quota(p_subscription_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.subscriptions set quota_used = greatest(quota_used - 1, 0)
   where id = p_subscription_id and quota_total is not null and ends_at > now();
$$;
revoke all on function private.restore_quota(uuid) from public, anon, authenticated;

create or replace function public.refund_fixture(p_fixture_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_fixture   record;
  v_reason    text;
  v_refund    boolean := coalesce((private.setting('refund_on_cancel', 'true') #>> '{}')::boolean, true);
  v_unlock    record;
  v_balance   integer;
  v_amount    integer;
  v_refunded  integer := 0;
  v_credits   integer := 0;
  v_voided    integer := 0;
  v_quota     integer := 0;
begin
  select f.id, f.status_short, f.kickoff_at, f.original_kickoff_at, h.name as home_name, a.name as away_name
    into v_fixture
    from public.fixtures f
    join public.teams h on h.id = f.home_team_id
    join public.teams a on a.id = f.away_team_id
   where f.id = p_fixture_id
   for update of f;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_fixture.status_short = 'CANC' then
    v_reason := 'match annulé';
  elsif v_fixture.status_short = 'ABD' then
    v_reason := 'match arrêté';
  elsif v_fixture.status_short = 'PST' and (
          v_fixture.original_kickoff_at is null
       or v_fixture.kickoff_at <= v_fixture.original_kickoff_at
       or v_fixture.kickoff_at - v_fixture.original_kickoff_at > interval '48 hours'
       ) then
    v_reason := 'match reporté';
  else
    return jsonb_build_object('ok', false, 'code', 'NOT_ELIGIBLE', 'status', v_fixture.status_short);
  end if;
  if v_refund then
    for v_unlock in
      select u.id, u.user_id, u.credits_spent, u.subscription_id,
             u.credits_spent - coalesce((select sum(r.credits) from public.unlock_partial_refunds r where r.unlock_id = u.id), 0)::integer as remaining
        from public.unlocks u
       where u.fixture_id = p_fixture_id and u.refunded_at is null
       order by u.user_id, u.id
       for update of u
    loop
      v_amount := greatest(v_unlock.remaining, 0);
      if v_amount > 0 then
        select w.balance into v_balance from public.wallets w where w.user_id = v_unlock.user_id for update;
        update public.wallets set balance = v_balance + v_amount where user_id = v_unlock.user_id;
        insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
        values (v_unlock.user_id, 'refund', v_amount, v_balance + v_amount, 'fixture', p_fixture_id::text,
                'Remboursement : ' || v_fixture.home_name || ' – ' || v_fixture.away_name || ' (' || v_reason || ')');
        v_credits := v_credits + v_amount;
      end if;
      if v_unlock.subscription_id is not null then
        perform private.restore_quota(v_unlock.subscription_id);
        v_quota := v_quota + 1;
      end if;
      update public.unlocks set refunded_at = now() where id = v_unlock.id;
      v_refunded := v_refunded + 1;
    end loop;
  end if;
  update public.predictions
     set result = 'void', settled_at = now()
   where fixture_id = p_fixture_id and result = 'pending';
  get diagnostics v_voided = row_count;
  return jsonb_build_object('ok', true, 'reason', v_reason, 'refund_enabled', v_refund,
                            'refunded_unlocks', v_refunded, 'refunded_credits', v_credits, 'restored_quota', v_quota, 'voided', v_voided);
end;
$function$;

create or replace function private.refund_voided_market(p_fixture_id bigint, p_market text, p_reason text)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_fixture  record;
  v_label    text;
  v_unlock   record;
  v_balance  integer;
  v_amount   integer;
  v_base     integer;
  v_total    integer;
  v_already  integer;
  v_tx_id    bigint;
  v_credits  integer := 0;
begin
  select f.competition_id, h.name || ' – ' || a.name as match into v_fixture
    from public.fixtures f
    join public.teams h on h.id = f.home_team_id
    join public.teams a on a.id = f.away_team_id
   where f.id = p_fixture_id;
  select m.label into v_label from public.markets m where m.code = p_market;

  for v_unlock in
    select u.id, u.user_id, u.credits_spent, u.subscription_id from public.unlocks u
     where u.fixture_id = p_fixture_id and u.market_code = p_market and u.refunded_at is null
     order by u.user_id, u.id
     for update
  loop
    if v_unlock.credits_spent > 0 then
      select w.balance into v_balance from public.wallets w where w.user_id = v_unlock.user_id for update;
      update public.wallets set balance = v_balance + v_unlock.credits_spent where user_id = v_unlock.user_id;
      insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
      values (v_unlock.user_id, 'refund', v_unlock.credits_spent, v_balance + v_unlock.credits_spent, 'fixture', p_fixture_id::text,
              'Remboursement : ' || coalesce(v_label, p_market) || ', ' || v_fixture.match || ' (' || p_reason || ')');
      v_credits := v_credits + v_unlock.credits_spent;
    end if;
    if v_unlock.subscription_id is not null then
      perform private.restore_quota(v_unlock.subscription_id);
    end if;
    update public.unlocks set refunded_at = now() where id = v_unlock.id;
  end loop;

  v_base := coalesce(private.base_price(v_fixture.competition_id, p_market), 0);
  select coalesce(sum(coalesce(private.base_price(v_fixture.competition_id, p.market_code), 0)), 0)::integer into v_total
    from public.predictions p
   where p.fixture_id = p_fixture_id and p.status = 'published';

  for v_unlock in
    select u.id, u.user_id, u.credits_spent from public.unlocks u
     where u.fixture_id = p_fixture_id and u.market_code is null and u.refunded_at is null
       and not exists (select 1 from public.unlock_partial_refunds r where r.unlock_id = u.id and r.market_code = p_market)
     order by u.user_id, u.id
     for update
  loop
    select coalesce(sum(r.credits), 0)::integer into v_already
      from public.unlock_partial_refunds r where r.unlock_id = v_unlock.id;
    v_amount := case when v_total > 0 then ceil(v_unlock.credits_spent::numeric * v_base / v_total)::integer else 0 end;
    v_amount := greatest(0, least(v_amount, v_unlock.credits_spent - v_already));
    v_tx_id := null;
    if v_amount > 0 then
      select w.balance into v_balance from public.wallets w where w.user_id = v_unlock.user_id for update;
      update public.wallets set balance = v_balance + v_amount where user_id = v_unlock.user_id;
      insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
      values (v_unlock.user_id, 'refund', v_amount, v_balance + v_amount, 'fixture', p_fixture_id::text,
              'Remboursement partiel du match complet : ' || coalesce(v_label, p_market) || ', ' || v_fixture.match || ' (' || p_reason || ')')
      returning id into v_tx_id;
      v_credits := v_credits + v_amount;
    end if;
    insert into public.unlock_partial_refunds (unlock_id, user_id, fixture_id, market_code, credits, transaction_id)
    values (v_unlock.id, v_unlock.user_id, p_fixture_id, p_market, v_amount, v_tx_id);
  end loop;
  return v_credits;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 13. Packs de crédits abandonnés (décision du 01/12/2026) : retirés de la vente,
--     conservés pour l'historique ; les crédits déjà acquis restent utilisables.
-- ---------------------------------------------------------------------------
update public.credit_packs set is_active = false where is_active;
