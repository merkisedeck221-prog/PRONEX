-- Combiné 6/7 : résolution des matchs des combinés et statistiques d'administration.
-- Rollback : supabase/rollbacks/20261210100000_combo_settlement_down.sql

-- ---------------------------------------------------------------------------
-- 1. Résolution (tâche settle-predictions, service_role)
--    Avant-match : public.settle_outcome_full (mêmes règles que les pronostics partagés,
--    score du temps réglementaire ; corners / cartons d'un match prolongé = annulé + rendu,
--    statistiques absentes après 7 jours = annulé + rendu).
--    En direct : public.live_line_outcome (mêmes règles que les coupons live).
--    Match annulé, abandonné, sur tapis vert, ou reporté depuis plus de 48 h = annulé + rendu.
-- ---------------------------------------------------------------------------
create or replace function public.settle_combo_legs()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_settled  integer := 0;
  v_voided   integer := 0;
  v_waiting  integer := 0;
  v_invalid  integer := 0;
  v_credits  integer := 0;
  r          record;
  v_result   text;
  v_stat     integer;
  v_void     boolean;
begin
  for r in
    select l.id, l.mode, l.market, l.selection,
           f.status_short, f.kickoff_at, f.ft_home, f.ft_away, f.ht_home, f.ht_away,
           f.corners_home + f.corners_away as corners, f.cards_home + f.cards_away as cards
      from public.combo_version_legs l
      join public.fixtures f on f.id = l.fixture_id
     where l.status = 'succeeded' and l.result = 'pending'
       and (f.status_short in ('FT', 'AET', 'PEN', 'CANC', 'ABD', 'AWD', 'WO')
            or (f.status_short = 'PST' and f.kickoff_at < now() - interval '48 hours'))
     order by l.created_at
     limit 2000
     for update of l skip locked
  loop
    v_void := r.status_short in ('CANC', 'ABD', 'AWD', 'WO', 'PST');
    if not v_void and (r.ft_home is null or r.ft_away is null) then
      v_waiting := v_waiting + 1;
      continue;
    end if;

    if not v_void and r.mode = 'prematch' and r.market in ('CORNERS_OVER_UNDER_9_5', 'CARDS_OVER_UNDER_4_5') then
      v_stat := case when r.market = 'CORNERS_OVER_UNDER_9_5' then r.corners else r.cards end;
      if r.status_short in ('AET', 'PEN') or (v_stat is null and r.kickoff_at < now() - interval '7 days') then
        v_void := true;
      elsif v_stat is null then
        v_waiting := v_waiting + 1;
        continue;
      end if;
    end if;

    if v_void then
      update public.combo_version_legs set result = 'void', settled_at = now() where id = r.id;
      v_credits := v_credits + private.combo_refund_leg(r.id);
      v_voided := v_voided + 1;
      continue;
    end if;

    v_result := case when r.mode = 'live'
      then public.live_line_outcome(r.market, r.selection, r.ft_home, r.ft_away)
      else public.settle_outcome_full(r.market, r.selection, r.ft_home, r.ft_away, r.ht_home, r.ht_away, r.corners, r.cards)::text
    end;
    if v_result is null or v_result not in ('won', 'lost', 'void') then
      v_invalid := v_invalid + 1;
      continue;
    end if;
    update public.combo_version_legs set result = v_result, settled_at = now() where id = r.id;
    if v_result = 'void' then
      v_credits := v_credits + private.combo_refund_leg(r.id);
      v_voided := v_voided + 1;
    else
      v_settled := v_settled + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'settled', v_settled, 'voided', v_voided, 'waiting', v_waiting,
                            'invalid', v_invalid, 'refunded_credits', v_credits);
end;
$$;
revoke all on function public.settle_combo_legs() from public, anon, authenticated;
grant execute on function public.settle_combo_legs() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Statistiques du Combiné (administration, double authentification via is_admin)
--    Latence p50 / p95 par mode, premier match affiché, combiné complet, taux d'échec,
--    taux de cache, coût estimé, crédits rendus, résultats.
-- ---------------------------------------------------------------------------
create or replace function public.admin_combo_stats(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90));
begin
  if not public.is_admin() then return private.forbidden(); end if;
  return jsonb_build_object(
    'ok', true,
    'days', least(greatest(coalesce(p_days, 7), 1), 90),
    'by_mode', coalesce((
      select jsonb_agg(x order by x.mode) from (
        select l.mode,
               count(*) as legs,
               count(*) filter (where l.status = 'succeeded') as succeeded,
               count(*) filter (where l.status = 'failed') as failed,
               count(*) filter (where l.status = 'excluded') as excluded,
               count(*) filter (where l.cache_hit) as cache_hits,
               percentile_cont(0.5) within group (order by l.latency_ms) filter (where l.status = 'succeeded' and not coalesce(l.cache_hit, false)) as p50_ms,
               percentile_cont(0.95) within group (order by l.latency_ms) filter (where l.status = 'succeeded' and not coalesce(l.cache_hit, false)) as p95_ms,
               percentile_cont(0.5) within group (order by l.latency_ms) filter (where l.status = 'succeeded' and l.cache_hit) as p50_cache_ms,
               round(coalesce(avg(l.cost_usd) filter (where l.status = 'succeeded' and not coalesce(l.cache_hit, false)), 0)::numeric, 6) as avg_cost_usd,
               round(coalesce(sum(l.cost_usd), 0)::numeric, 4) as cost_usd,
               count(*) filter (where l.result = 'won') as won,
               count(*) filter (where l.result = 'lost') as lost
          from public.combo_version_legs l
         where l.created_at >= v_since and l.status <> 'pending'
         group by l.mode) x), '[]'::jsonb),
    'versions', (
      select jsonb_build_object(
        'count', count(*),
        'succeeded', count(*) filter (where v.status = 'succeeded'),
        'partial', count(*) filter (where v.status = 'partial'),
        'failed', count(*) filter (where v.status = 'failed'),
        'running', count(*) filter (where v.status = 'running'),
        'first_leg_p50_ms', percentile_cont(0.5) within group (order by v.first_leg_ms),
        'first_leg_p95_ms', percentile_cont(0.95) within group (order by v.first_leg_ms),
        'total_p50_ms', percentile_cont(0.5) within group (order by v.latency_ms) filter (where v.kind = 'full'),
        'total_p95_ms', percentile_cont(0.95) within group (order by v.latency_ms) filter (where v.kind = 'full'),
        'credits_charged', coalesce(sum(v.credits_charged), 0),
        'credits_refunded', coalesce(sum(v.credits_refunded), 0),
        'cost_usd', round(coalesce(sum(v.cost_usd), 0)::numeric, 4))
        from public.combo_versions v where v.created_at >= v_since),
    'errors', coalesce((
      select jsonb_agg(x order by x.count desc) from (
        select coalesce(l.error, 'inconnu') as code, count(*) as count
          from public.combo_version_legs l
         where l.created_at >= v_since and l.status in ('failed', 'excluded')
         group by 1 order by 2 desc limit 10) x), '[]'::jsonb),
    'combos', (select count(*) from public.combos c where c.created_at >= v_since)
  );
end;
$$;
revoke all on function public.admin_combo_stats(integer) from public, anon;
grant execute on function public.admin_combo_stats(integer) to authenticated;
