import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { LiveMarket } from "./markets";
import type { LiveEventView, LiveMatchView } from "./types";

/**
 * Lectures du module Live par la session de l'utilisateur (RLS) :
 *  - direct : matchs visibles uniquement, colonnes publiques de live_fixtures ;
 *  - coupons : uniquement ceux de l'utilisateur.
 */

/** Un match terminé reste affiché ce temps-là sur la page Live. */
export const RECENTLY_ENDED_MS = 10 * 60_000;

const LIVE_SELECT =
  "fixture_id, status_short, elapsed, extra, goals_home, goals_away, is_live, event_version, updated_at, fixtures!inner(kickoff_at, competition:competitions!inner(name), home:teams!fixtures_home_team_id_fkey(name, logo_url), away:teams!fixtures_away_team_id_fkey(name, logo_url))";

type LiveRow = {
  fixture_id: number;
  status_short: string;
  elapsed: number | null;
  extra: number | null;
  goals_home: number;
  goals_away: number;
  is_live: boolean;
  event_version: number;
  updated_at: string;
  fixtures: {
    kickoff_at: string;
    competition: { name: string };
    home: { name: string; logo_url: string | null };
    away: { name: string; logo_url: string | null };
  };
};

async function attachEvents(rows: LiveRow[]): Promise<LiveMatchView[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const { data: events, error } = await supabase
    .from("live_events")
    .select("fixture_id, kind, minute, extra_minute, team_side, player_name, position")
    .in("fixture_id", rows.map((r) => r.fixture_id))
    .order("position", { ascending: true });
  if (error) throw new Error(`Événements indisponibles : ${error.message}`);
  const byFixture = new Map<number, LiveEventView[]>();
  for (const e of events ?? []) {
    const list = byFixture.get(e.fixture_id) ?? [];
    list.push({
      kind: e.kind as LiveEventView["kind"],
      minute: e.minute,
      extraMinute: e.extra_minute,
      side: e.team_side as LiveEventView["side"],
      player: e.player_name,
    });
    byFixture.set(e.fixture_id, list);
  }
  return rows.map((r) => ({
    fixtureId: r.fixture_id,
    competition: r.fixtures.competition.name,
    home: { name: r.fixtures.home.name, logo: r.fixtures.home.logo_url },
    away: { name: r.fixtures.away.name, logo: r.fixtures.away.logo_url },
    status: r.status_short,
    elapsed: r.elapsed,
    extra: r.extra,
    goalsHome: r.goals_home,
    goalsAway: r.goals_away,
    isLive: r.is_live,
    eventVersion: r.event_version,
    updatedAt: r.updated_at,
    events: (byFixture.get(r.fixture_id) ?? []).sort((a, b) => a.minute - b.minute || (a.extraMinute ?? 0) - (b.extraMinute ?? 0)),
  }));
}

/** Matchs en direct (et terminés depuis moins de 10 min), les plus récents d'abord. */
export async function listLiveMatches(now = new Date()): Promise<LiveMatchView[]> {
  const supabase = await createClient();
  const since = new Date(now.getTime() - RECENTLY_ENDED_MS).toISOString();
  const { data, error } = await supabase
    .from("live_fixtures")
    .select(LIVE_SELECT)
    .or(`is_live.eq.true,updated_at.gte.${since}`)
    .limit(100);
  if (error) throw new Error(`Direct indisponible : ${error.message}`);
  const rows = (data ?? []) as unknown as LiveRow[];
  rows.sort(
    (a, b) => Number(b.is_live) - Number(a.is_live) || a.fixtures.kickoff_at.localeCompare(b.fixtures.kickoff_at),
  );
  return attachEvents(rows);
}

/** État en direct de matchs précis (page d'un coupon), qu'ils soient encore en cours ou non. */
export async function getLiveMatches(fixtureIds: readonly number[]): Promise<LiveMatchView[]> {
  if (fixtureIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("live_fixtures").select(LIVE_SELECT).in("fixture_id", [...fixtureIds]);
  if (error) throw new Error(`Direct indisponible : ${error.message}`);
  return attachEvents((data ?? []) as unknown as LiveRow[]);
}

// ----------------------------------------------------------------------------
// Coupons
// ----------------------------------------------------------------------------
export type LiveCouponLineView = {
  id: string;
  fixtureId: number;
  home: string;
  away: string;
  market: LiveMarket;
  selection: string;
  probability: number;
  explanation: string;
  odd: number | null;
  minuteAt: number | null;
  scoreHomeAt: number;
  scoreAwayAt: number;
  eventVersionAt: number;
  creditsSpent: number;
  status: "active" | "removed" | "replaced";
  result: "pending" | "won" | "lost" | "void";
  createdAt: string;
};

export type LiveCouponView = { id: string; createdAt: string; lines: LiveCouponLineView[] };

const LINE_SELECT =
  "id, coupon_id, fixture_id, market, selection, probability, explanation, odd, minute_at, score_home_at, score_away_at, event_version_at, credits_spent, status, result, created_at, fixtures!inner(home:teams!fixtures_home_team_id_fkey(name), away:teams!fixtures_away_team_id_fkey(name))";

type LineRow = {
  id: string;
  coupon_id: string;
  fixture_id: number;
  market: string;
  selection: string;
  probability: number;
  explanation: string;
  odd: number | null;
  minute_at: number | null;
  score_home_at: number;
  score_away_at: number;
  event_version_at: number;
  credits_spent: number;
  status: string;
  result: string;
  created_at: string;
  fixtures: { home: { name: string }; away: { name: string } };
};

function toLine(r: LineRow): LiveCouponLineView {
  return {
    id: r.id,
    fixtureId: r.fixture_id,
    home: r.fixtures.home.name,
    away: r.fixtures.away.name,
    market: r.market as LiveMarket,
    selection: r.selection,
    probability: r.probability,
    explanation: r.explanation,
    odd: r.odd === null ? null : Number(r.odd),
    minuteAt: r.minute_at,
    scoreHomeAt: r.score_home_at,
    scoreAwayAt: r.score_away_at,
    eventVersionAt: r.event_version_at,
    creditsSpent: r.credits_spent,
    status: r.status as LiveCouponLineView["status"],
    result: r.result as LiveCouponLineView["result"],
    createdAt: r.created_at,
  };
}

export async function getLiveCoupon(couponId: string): Promise<LiveCouponView | null> {
  const supabase = await createClient();
  const { data: coupon } = await supabase.from("live_coupons").select("id, created_at").eq("id", couponId).maybeSingle();
  if (!coupon) return null;
  const { data, error } = await supabase
    .from("live_coupon_lines")
    .select(LINE_SELECT)
    .eq("coupon_id", couponId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Coupon indisponible : ${error.message}`);
  return { id: coupon.id, createdAt: coupon.created_at, lines: ((data ?? []) as unknown as LineRow[]).map(toLine) };
}

export const LIVE_COUPONS_LIMIT = 30;

/** Historique « Mes coupons live » : les plus récents d'abord, toutes lignes comprises. */
export async function listLiveCoupons(userId: string): Promise<LiveCouponView[]> {
  const supabase = await createClient();
  const { data: coupons, error } = await supabase
    .from("live_coupons")
    .select("id, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(LIVE_COUPONS_LIMIT);
  if (error) throw new Error(`Coupons indisponibles : ${error.message}`);
  if (!coupons?.length) return [];
  const { data: lines, error: linesError } = await supabase
    .from("live_coupon_lines")
    .select(LINE_SELECT)
    .in("coupon_id", coupons.map((c) => c.id))
    .order("created_at", { ascending: true });
  if (linesError) throw new Error(`Coupons indisponibles : ${linesError.message}`);
  const rows = (lines ?? []) as unknown as LineRow[];
  return coupons.map((c) => ({ id: c.id, createdAt: c.created_at, lines: rows.filter((r) => r.coupon_id === c.id).map(toLine) }));
}
