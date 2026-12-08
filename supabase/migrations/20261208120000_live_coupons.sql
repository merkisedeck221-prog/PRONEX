-- ============================================================================
-- Module Live (décision du porteur, 08/12/2026) : matchs en direct et coupons
-- live générés pour l'utilisateur, payés en crédits (1 ligne = coût d'un
-- pronostic du pack utilisé), avec historique privé et résolution automatique.
--
-- Aucune table existante n'est modifiée :
--   * live_fixtures / live_events : copie du direct d'API-Football (tâche sync-live),
--     séparée de public.fixtures pour ne pas interférer avec la résolution existante ;
--   * live_coupons / live_coupon_lines : coupons de l'utilisateur, écrits UNIQUEMENT
--     par public.save_live_lines (service_role, après une génération réussie),
--     contenu figé (déclencheur), aucune écriture directe par l'API ;
--   * débit par private.pick_lot (packs à niveau / Illimité) sous verrou du portefeuille ;
--     ligne annulée (match annulé, abandonné) = crédits rendus au lot (private.restore_quota).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Direct : état du match et événements clés (buts, cartons rouges)
-- ---------------------------------------------------------------------------
create table public.live_fixtures (
  fixture_id        bigint primary key references public.fixtures (id) on delete cascade,
  status_short      text not null check (status_short ~ '^[A-Z0-9]{1,5}$'),
  elapsed           smallint check (elapsed between 0 and 200),
  extra             smallint check (extra between 0 and 60),
  goals_home        smallint not null default 0 check (goals_home between 0 and 50),
  goals_away        smallint not null default 0 check (goals_away between 0 and 50),
  is_live           boolean not null default true,
  -- Incrémentée à chaque changement de score, de but ou de carton rouge :
  -- une ligne de coupon générée avant devient « périmée ».
  event_version     integer not null default 0 check (event_version >= 0),
  event_signature   text not null default '' check (char_length(event_signature) <= 2000),
  stats             jsonb,
  stats_fetched_at  timestamptz,
  odds              jsonb,
  odds_fetched_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.live_fixtures is 'Direct (API-Football /fixtures?live=all), écrit par la tâche sync-live (service_role).';

create index live_fixtures_is_live_idx on public.live_fixtures (is_live) where is_live;

create trigger live_fixtures_set_updated_at
  before update on public.live_fixtures
  for each row execute function public.set_updated_at();

create table public.live_events (
  id            bigint generated always as identity primary key,
  fixture_id    bigint not null references public.fixtures (id) on delete cascade,
  position      smallint not null check (position between 0 and 500),
  kind          text not null check (kind in ('goal', 'own_goal', 'penalty_goal', 'red_card')),
  minute        smallint not null check (minute between 0 and 200),
  extra_minute  smallint check (extra_minute between 0 and 60),
  team_side     text not null check (team_side in ('home', 'away')),
  player_name   text check (char_length(player_name) <= 80),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint live_events_position_unique unique (fixture_id, position)
);
comment on table public.live_events is 'Buts et cartons rouges du direct, tels que renvoyés par API-Football (jamais inventés).';

create trigger live_events_set_updated_at
  before update on public.live_events
  for each row execute function public.set_updated_at();

alter table public.live_fixtures enable row level security;
alter table public.live_events enable row level security;

-- Lecture par les utilisateurs connectés, matchs visibles uniquement. Aucune écriture.
create policy live_fixtures_select on public.live_fixtures
  for select to authenticated using (public.is_fixture_visible(fixture_id));
create policy live_events_select on public.live_events
  for select to authenticated using (public.is_fixture_visible(fixture_id));

-- Les statistiques et cotes brutes ne sont lues que par le serveur.
revoke select on public.live_fixtures from anon, authenticated;
grant select (fixture_id, status_short, elapsed, extra, goals_home, goals_away, is_live, event_version, updated_at)
  on public.live_fixtures to authenticated;
revoke all on public.live_events from anon;
revoke insert, update, delete on public.live_fixtures, public.live_events from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Coupons live (privés)
-- ---------------------------------------------------------------------------
create table public.live_coupons (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index live_coupons_user_idx on public.live_coupons (user_id, created_at desc);
create trigger live_coupons_set_updated_at
  before update on public.live_coupons
  for each row execute function public.set_updated_at();

create table public.live_coupon_lines (
  id                uuid primary key default gen_random_uuid(),
  coupon_id         uuid not null references public.live_coupons (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  fixture_id        bigint not null references public.fixtures (id) on delete restrict,
  market            text not null check (market in ('RESULT', 'DOUBLE_CHANCE', 'TOTAL_GOALS', 'BTTS')),
  selection         text not null,
  probability       smallint not null check (probability between 1 and 99),
  explanation       text not null check (char_length(explanation) between 1 and 400),
  odd               numeric(8, 3) check (odd is null or odd > 1),
  minute_at         smallint check (minute_at between 0 and 200),
  score_home_at     smallint not null check (score_home_at >= 0),
  score_away_at     smallint not null check (score_away_at >= 0),
  event_version_at  integer not null check (event_version_at >= 0),
  credits_spent     integer not null default 0 check (credits_spent >= 0),
  subscription_id   uuid references public.subscriptions (id) on delete set null,
  via               text not null check (via in ('pack', 'subscription')),
  status            text not null default 'active' check (status in ('active', 'removed', 'replaced')),
  result            text not null default 'pending' check (result in ('pending', 'won', 'lost', 'void')),
  settled_at        timestamptz,
  refunded_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint live_coupon_lines_selection_check check (
       (market = 'RESULT' and selection in ('1', 'X', '2'))
    or (market = 'DOUBLE_CHANCE' and selection in ('1X', '12', 'X2'))
    or (market = 'BTTS' and selection in ('YES', 'NO'))
    or (market = 'TOTAL_GOALS' and selection ~ '^(OVER|UNDER)_[0-9]\.5$')
  )
);
comment on table public.live_coupon_lines is 'Lignes de coupons live. Écrites uniquement par save_live_lines (service_role) ; contenu figé.';

create index live_coupon_lines_coupon_idx on public.live_coupon_lines (coupon_id, created_at);
create index live_coupon_lines_user_idx on public.live_coupon_lines (user_id, created_at desc);
create index live_coupon_lines_pending_idx on public.live_coupon_lines (fixture_id) where result = 'pending';
create index live_coupon_lines_subscription_idx on public.live_coupon_lines (subscription_id);

create trigger live_coupon_lines_set_updated_at
  before update on public.live_coupon_lines
  for each row execute function public.set_updated_at();

-- Contenu figé : seuls le statut d'affichage et la résolution évoluent ; jamais de suppression.
create or replace function private.protect_live_line()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Ligne de coupon live % : suppression interdite', old.id using errcode = 'P0001';
  end if;
  if new.coupon_id is distinct from old.coupon_id or new.user_id is distinct from old.user_id
     or new.fixture_id is distinct from old.fixture_id or new.market is distinct from old.market
     or new.selection is distinct from old.selection or new.probability is distinct from old.probability
     or new.explanation is distinct from old.explanation or new.odd is distinct from old.odd
     or new.minute_at is distinct from old.minute_at or new.score_home_at is distinct from old.score_home_at
     or new.score_away_at is distinct from old.score_away_at or new.event_version_at is distinct from old.event_version_at
     or new.credits_spent is distinct from old.credits_spent or new.via is distinct from old.via
     or new.created_at is distinct from old.created_at then
    raise exception 'Ligne de coupon live % : contenu figé', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger live_coupon_lines_protect
  before update or delete on public.live_coupon_lines
  for each row execute function private.protect_live_line();

alter table public.live_coupons enable row level security;
alter table public.live_coupon_lines enable row level security;

-- Lecture : ses propres coupons ; l'admin voit tout (aal2 via is_admin()).
create policy live_coupons_select on public.live_coupons
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy live_coupon_lines_select on public.live_coupon_lines
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());

revoke all on public.live_coupons, public.live_coupon_lines from anon;
revoke insert, update, delete on public.live_coupons, public.live_coupon_lines from authenticated;

-- ---------------------------------------------------------------------------
-- 3. Coût : lot qui paierait des lignes live (catégorie « classic »)
-- ---------------------------------------------------------------------------

-- Lignes live payées par un abonnement Illimité dans les dernières 24 h
-- (s'ajoutent aux déblocages pour la limite quotidienne).
create or replace function private.subscription_uses_today(p_user uuid)
returns integer
language sql
stable
security definer
set search_path to ''
as $$
  select (select count(*) from public.unlocks u join public.subscriptions s on s.id = u.subscription_id
           where u.user_id = p_user and s.kind = 'subscription' and u.created_at > now() - interval '1 day')::integer
       + (select count(*) from public.live_coupon_lines l
           where l.user_id = p_user and l.via = 'subscription' and l.created_at > now() - interval '1 day')::integer;
$$;
revoke all on function private.subscription_uses_today(uuid) from public, anon, authenticated;

-- Devis avant génération (aucun débit) : l'utilisateur peut-il payer p_lines lignes ?
create or replace function public.get_live_quote(p_lines integer)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_sub    public.subscriptions;
  v_left   integer;
  v_cost   integer := 0;
  v_unit   integer;
  v_need   integer := greatest(coalesce(p_lines, 1), 1);
  r        record;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour générer un coupon.');
  end if;
  if p_lines is null or p_lines < 1 or p_lines > 10 then
    return jsonb_build_object('ok', false, 'code', 'INVALID', 'message', 'Choisissez entre 1 et 10 matchs.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Le générateur est momentanément suspendu (maintenance).');
  end if;

  -- Abonnement Illimité : aucun crédit, dans la limite quotidienne.
  select s.* into v_sub from public.subscriptions s
   where s.user_id = v_user and s.kind = 'subscription' and s.starts_at <= now() and s.ends_at > now()
     and 'classic' = any (s.categories)
   order by s.ends_at asc limit 1;
  if v_sub.id is not null then
    v_left := v_sub.daily_unlock_limit - private.subscription_uses_today(v_user);
    if v_left >= v_need then
      return jsonb_build_object('ok', true, 'via', 'subscription', 'credits', 0, 'unit_cost', 0, 'lines', v_need);
    end if;
    return jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT',
      'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.');
  end if;

  -- Packs : les crédits qui expirent le plus tôt d'abord (même ordre que pick_lot).
  for r in
    select s.quota_total - s.quota_used as left_credits, s.unit_cost
      from public.subscriptions s
     where s.user_id = v_user and s.kind = 'pack' and s.starts_at <= now() and s.ends_at > now()
       and 'classic' = any (s.categories) and s.unit_cost > 0
     order by s.ends_at asc, private.level_rank(s.ai_level) asc, s.created_at asc
  loop
    while v_need > 0 and r.left_credits >= r.unit_cost loop
      r.left_credits := r.left_credits - r.unit_cost;
      v_cost := v_cost + r.unit_cost;
      v_unit := coalesce(v_unit, r.unit_cost);
      v_need := v_need - 1;
    end loop;
  end loop;
  if v_need = 0 then
    return jsonb_build_object('ok', true, 'via', 'pack', 'credits', v_cost, 'unit_cost', v_unit, 'lines', p_lines);
  end if;
  return private.lot_refusal(v_user, 'classic', false)
      || jsonb_build_object('message', case when v_cost > 0
           then 'Crédits insuffisants pour ' || p_lines || ' ligne(s) : retirez un match ou rechargez un pack.'
           else (private.lot_refusal(v_user, 'classic', false) ->> 'message') end);
end;
$$;
revoke all on function public.get_live_quote(integer) from public, anon;
grant execute on function public.get_live_quote(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Enregistrement après génération réussie (serveur uniquement) : débit + lignes
--    p_lines : [{fixture_id, market, selection, probability, explanation, odd,
--                minute_at, score_home_at, score_away_at, event_version_at}]
--    p_replace_line_id : ligne régénérée (marquée « replaced », reste payée et visible dans l'historique).
--    Tout ou rien : si une ligne ne peut pas être payée, rien n'est débité ni enregistré.
-- ---------------------------------------------------------------------------
create or replace function public.save_live_lines(p_user_id uuid, p_coupon_id uuid, p_lines jsonb, p_replace_line_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_coupon   uuid := p_coupon_id;
  v_line     jsonb;
  v_lot      public.subscriptions;
  v_ids      uuid[] := '{}';
  v_id       uuid;
  v_credits  integer := 0;
  v_fixture  bigint;
  v_live     public.live_fixtures;
  v_refusal  jsonb;
begin
  if p_user_id is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 10 then
    return jsonb_build_object('ok', false, 'code', 'INVALID', 'message', 'Coupon invalide.');
  end if;
  if exists (select 1 from public.profiles p where p.id = p_user_id and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;

  -- Verrou par utilisateur (même verrou que les déblocages).
  perform 1 from public.wallets w where w.user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Portefeuille introuvable.');
  end if;

  begin
    if v_coupon is null then
      insert into public.live_coupons (user_id) values (p_user_id) returning id into v_coupon;
    elsif not exists (select 1 from public.live_coupons c where c.id = v_coupon and c.user_id = p_user_id) then
      return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Coupon introuvable.');
    end if;

    if p_replace_line_id is not null then
      update public.live_coupon_lines set status = 'replaced'
       where id = p_replace_line_id and coupon_id = v_coupon and user_id = p_user_id and status = 'active';
      if not found then
        return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ligne introuvable.');
      end if;
    end if;

    for v_line in select * from jsonb_array_elements(p_lines) loop
      v_fixture := (v_line ->> 'fixture_id')::bigint;
      select * into v_live from public.live_fixtures lf where lf.fixture_id = v_fixture;
      if v_live.fixture_id is null or not v_live.is_live or not public.is_fixture_visible(v_fixture) then
        raise exception using errcode = 'P0001', message = 'LIVE_CLOSED';
      end if;
      -- Le serveur a généré la ligne sur l'état courant du match : un but entre-temps la rendrait périmée.
      if (v_line ->> 'event_version_at')::integer <> v_live.event_version then
        raise exception using errcode = 'P0001', message = 'LIVE_CHANGED';
      end if;

      select s.* into v_lot from public.subscriptions s
       where s.id = (private.pick_lot(p_user_id, 'classic', false)).id
       for update;
      if v_lot.id is null then
        raise exception using errcode = 'P0001', message = 'NO_LOT';
      end if;
      if v_lot.kind = 'subscription' then
        if private.subscription_uses_today(p_user_id) >= v_lot.daily_unlock_limit then
          raise exception using errcode = 'P0001', message = 'DAILY_LIMIT';
        end if;
      else
        update public.subscriptions set quota_used = quota_used + unit_cost where id = v_lot.id;
        v_credits := v_credits + v_lot.unit_cost;
      end if;

      insert into public.live_coupon_lines (
        coupon_id, user_id, fixture_id, market, selection, probability, explanation, odd,
        minute_at, score_home_at, score_away_at, event_version_at,
        credits_spent, subscription_id, via)
      values (
        v_coupon, p_user_id, v_fixture, v_line ->> 'market', v_line ->> 'selection',
        (v_line ->> 'probability')::smallint, v_line ->> 'explanation', nullif(v_line ->> 'odd', '')::numeric,
        (v_line ->> 'minute_at')::smallint, (v_line ->> 'score_home_at')::smallint, (v_line ->> 'score_away_at')::smallint,
        (v_line ->> 'event_version_at')::integer,
        case when v_lot.kind = 'pack' then v_lot.unit_cost else 0 end, v_lot.id, v_lot.kind)
      returning id into v_id;
      v_ids := v_ids || v_id;
    end loop;
  exception when sqlstate 'P0001' then
    v_refusal := case sqlerrm
      when 'LIVE_CLOSED' then jsonb_build_object('ok', false, 'code', 'LIVE_CLOSED',
        'message', 'Un des matchs n''est plus en direct. Aucun crédit n''a été débité.')
      when 'LIVE_CHANGED' then jsonb_build_object('ok', false, 'code', 'LIVE_CHANGED',
        'message', 'Le score vient de changer. Relancez la génération : aucun crédit n''a été débité.')
      when 'DAILY_LIMIT' then jsonb_build_object('ok', false, 'code', 'DAILY_LIMIT',
        'message', 'Limite quotidienne de votre abonnement atteinte. Réessayez demain.')
      when 'NO_LOT' then private.lot_refusal(p_user_id, 'classic', false)
      else null end;
    if v_refusal is null then
      raise;
    end if;
    return v_refusal;
  end;

  return jsonb_build_object('ok', true, 'coupon_id', v_coupon, 'line_ids', to_jsonb(v_ids), 'credits_spent', v_credits);
end;
$$;
revoke all on function public.save_live_lines(uuid, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_live_lines(uuid, uuid, jsonb, uuid) to service_role;

-- Retirer une ligne de son coupon (affichage seulement : déjà générée, donc payée).
create or replace function public.remove_live_line(p_line_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous.');
  end if;
  update public.live_coupon_lines set status = 'removed'
   where id = p_line_id and user_id = (select auth.uid()) and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ligne introuvable.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.remove_live_line(uuid) from public, anon;
grant execute on function public.remove_live_line(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Résolution (score au temps réglementaire ft_home / ft_away)
--    Règles identiques à lib/live/settle.ts (test croisé tests/fixtures/live-settlement-cases.json).
-- ---------------------------------------------------------------------------
create or replace function public.live_line_outcome(p_market text, p_selection text, p_home integer, p_away integer)
returns text
language plpgsql
immutable
set search_path to ''
as $$
declare
  v_total numeric := p_home + p_away;
  v_line  numeric;
begin
  if p_home is null or p_away is null then
    return null;
  end if;
  case p_market
    when 'RESULT' then
      return case when (p_selection = '1' and p_home > p_away) or (p_selection = 'X' and p_home = p_away)
                       or (p_selection = '2' and p_home < p_away) then 'won' else 'lost' end;
    when 'DOUBLE_CHANCE' then
      return case when (p_selection = '1X' and p_home >= p_away) or (p_selection = '12' and p_home <> p_away)
                       or (p_selection = 'X2' and p_home <= p_away) then 'won' else 'lost' end;
    when 'BTTS' then
      return case when (p_selection = 'YES') = (p_home > 0 and p_away > 0) then 'won' else 'lost' end;
    when 'TOTAL_GOALS' then
      v_line := substring(p_selection from '_([0-9]\.5)$')::numeric;
      if v_line is null then return null; end if;
      return case when (p_selection like 'OVER_%' and v_total > v_line) or (p_selection like 'UNDER_%' and v_total < v_line)
                  then 'won' else 'lost' end;
    else
      return null;
  end case;
end;
$$;
grant execute on function public.live_line_outcome(text, text, integer, integer) to authenticated, service_role;

create or replace function public.settle_live_lines()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_settled  integer := 0;
  v_voided   integer := 0;
  r          record;
  v_result   text;
begin
  for r in
    select l.id, l.market, l.selection, l.subscription_id, l.via, l.refunded_at,
           f.status_short, f.ft_home, f.ft_away
      from public.live_coupon_lines l
      join public.fixtures f on f.id = l.fixture_id
     where l.result = 'pending'
       and f.status_short in ('FT', 'AET', 'PEN', 'CANC', 'ABD', 'AWD', 'WO')
     limit 2000
     for update of l
  loop
    if r.status_short in ('CANC', 'ABD', 'AWD', 'WO') then
      update public.live_coupon_lines set result = 'void', settled_at = now(),
             refunded_at = case when r.via = 'pack' then now() else refunded_at end
       where id = r.id;
      if r.via = 'pack' and r.subscription_id is not null and r.refunded_at is null then
        perform private.restore_quota(r.subscription_id);
      end if;
      v_voided := v_voided + 1;
    elsif r.ft_home is not null and r.ft_away is not null then
      v_result := public.live_line_outcome(r.market, r.selection, r.ft_home, r.ft_away);
      if v_result is not null then
        update public.live_coupon_lines set result = v_result, settled_at = now() where id = r.id;
        v_settled := v_settled + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'settled', v_settled, 'voided', v_voided);
end;
$$;
revoke all on function public.settle_live_lines() from public, anon, authenticated;
grant execute on function public.settle_live_lines() to service_role;

-- ---------------------------------------------------------------------------
-- 6. Planification : sync-live chaque minute, UNIQUEMENT s'il y a un match en
--    cours (aucun appel réseau ni ligne sync_runs sinon) ; purge des anciens passages
--    de sync-live et de live-details (statistiques et cotes demandées par le générateur).
-- ---------------------------------------------------------------------------
create or replace function private.live_window_open()
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
           select 1 from public.fixtures f join public.competitions c on c.id = f.competition_id
            where c.is_active and f.is_published
              and f.kickoff_at between now() - interval '170 minutes' and now() + interval '2 minutes'
              and f.status_short not in ('FT', 'AET', 'PEN', 'PST', 'CANC', 'ABD', 'AWD', 'WO'))
      or exists (select 1 from public.live_fixtures lf where lf.is_live);
$$;
revoke all on function private.live_window_open() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('sync-live', '* * * * *',
      $cron$select private.invoke_sync_job('sync-live') where private.live_window_open()$cron$);
    perform cron.schedule('purge-sync-live-runs', '23 4 * * *',
      $cron$delete from public.sync_runs where job in ('sync-live', 'live-details') and started_at < now() - interval '7 days'$cron$);
  end if;
end;
$$;
