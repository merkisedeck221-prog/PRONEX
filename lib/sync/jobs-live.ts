import "server-only";

import { z } from "zod";
import { fixtureStatisticsItemSchema } from "@/lib/api-football/schemas";
import { liveEventSignature, liveEventsFromApi, liveOddsFromApi, liveStatsFromApi } from "@/lib/live/convert";
import { liveFixtureItemSchema, liveOddsItemSchema } from "@/lib/live/schemas";
import type { Json } from "@/types/database";
import type { SyncContext, SyncJob } from "./runner";

/**
 * sync-live (Supabase Cron chaque minute, lancé UNIQUEMENT si private.live_window_open()) :
 * UN appel /fixtures?live=all (filtré sur notre calendrier) → score, minute, buts et cartons rouges des
 * matchs en cours, copiés dans live_fixtures / live_events. Les matchs qui ne sont
 * plus en direct passent is_live = false (leur dernier état reste lisible).
 * N'écrit jamais dans public.fixtures (la résolution existante n'est pas touchée).
 */

const WINDOW_BEFORE_MIN = 170;
const WINDOW_AFTER_MIN = 2;
const FINAL_OR_NOT_PLAYED = ["FT", "AET", "PEN", "PST", "CANC", "ABD", "AWD", "WO"];

type FixtureRef = { id: number; api_fixture_id: number; competition_api_id: number };

export async function syncLive(ctx: SyncContext): Promise<void> {
  const from = new Date(ctx.now.getTime() - WINDOW_BEFORE_MIN * 60_000).toISOString();
  const to = new Date(ctx.now.getTime() + WINDOW_AFTER_MIN * 60_000).toISOString();

  const [{ data: inWindow, error: e1 }, { data: liveRows, error: e2 }] = await Promise.all([
    ctx.db
      .from("fixtures")
      .select("id, api_fixture_id, competitions!inner(api_league_id, is_active)")
      .eq("is_published", true)
      .eq("competitions.is_active", true)
      .gte("kickoff_at", from)
      .lte("kickoff_at", to)
      .not("status_short", "in", `(${FINAL_OR_NOT_PLAYED.join(",")})`),
    ctx.db
      .from("live_fixtures")
      .select("fixture_id, event_signature, event_version, fixtures!inner(api_fixture_id, competitions!inner(api_league_id))")
      .eq("is_live", true),
  ]);
  if (e1 || e2) throw new Error(`lecture des matchs en direct : ${(e1 ?? e2)!.message}`);

  const refs = new Map<number, FixtureRef>();
  for (const f of inWindow ?? []) {
    refs.set(f.api_fixture_id, { id: f.id, api_fixture_id: f.api_fixture_id, competition_api_id: f.competitions.api_league_id });
  }
  for (const row of liveRows ?? []) {
    refs.set(row.fixtures.api_fixture_id, {
      id: row.fixture_id,
      api_fixture_id: row.fixtures.api_fixture_id,
      competition_api_id: row.fixtures.competitions.api_league_id,
    });
  }
  ctx.details.candidates = refs.size;
  if (refs.size === 0) return; // aucun match en cours : aucun appel API

  // `live=all` puis filtrage par notre calendrier : une liste de compétitions
  // (`live=39-61-…`) est refusée par API-Football au-delà de quelques
  // identifiants (« The Live field does not match… », 08/12/2026, 105 compétitions).
  // Même coût : 1 appel.
  const result = await ctx.api.get("/fixtures", { live: "all" }, z.array(liveFixtureItemSchema));

  const previous = new Map((liveRows ?? []).map((r) => [r.fixture_id, r]));
  const seen = new Set<number>();
  for (const item of result.data) {
    const ref = refs.get(item.fixture.id);
    if (!ref) continue; // match d'une compétition suivie mais absent de notre calendrier
    seen.add(ref.id);
    const goalsHome = item.goals.home ?? 0;
    const goalsAway = item.goals.away ?? 0;
    const events = liveEventsFromApi(item);
    const signature = liveEventSignature(goalsHome, goalsAway, events);
    const before = previous.get(ref.id);
    let version = before?.event_version ?? 0;
    const changed = !before || before.event_signature !== signature;

    if (!before) {
      const { data: existing } = await ctx.db
        .from("live_fixtures")
        .select("event_signature, event_version")
        .eq("fixture_id", ref.id)
        .maybeSingle();
      version = existing?.event_version ?? 0;
      if (existing && existing.event_signature !== signature) version += 1;
    } else if (changed) {
      version += 1;
    }

    const { error: upsertError } = await ctx.db.from("live_fixtures").upsert(
      {
        fixture_id: ref.id,
        status_short: item.fixture.status.short,
        elapsed: item.fixture.status.elapsed ?? null,
        extra: item.fixture.status.extra ?? null,
        goals_home: goalsHome,
        goals_away: goalsAway,
        is_live: true,
        event_version: version,
        event_signature: signature,
      },
      { onConflict: "fixture_id" },
    );
    if (upsertError) {
      ctx.error(`Direct du match ${ref.id} : ${upsertError.message}`);
      continue;
    }
    if (changed) {
      const { error: delError } = await ctx.db.from("live_events").delete().eq("fixture_id", ref.id);
      const { error: insError } = events.length
        ? await ctx.db.from("live_events").insert(events.map((e) => ({ ...e, fixture_id: ref.id })))
        : { error: null };
      if (delError || insError) ctx.error(`Événements du match ${ref.id} : ${(delError ?? insError)!.message}`);
    }
    ctx.processed(1);
  }

  // Matchs qui ne sont plus en direct (fin, interruption) : dernier état conservé.
  const ended = (liveRows ?? []).map((r) => r.fixture_id).filter((id) => !seen.has(id));
  if (ended.length) {
    const { error } = await ctx.db.from("live_fixtures").update({ is_live: false }).in("fixture_id", ended);
    if (error) ctx.error(`Fin du direct : ${error.message}`);
  }
  ctx.details.live = seen.size;
  ctx.details.ended = ended.length;
}

/** Statistiques et cotes en direct ne sont redemandées qu'au-delà de ce délai. */
export const LIVE_DETAILS_MAX_AGE_MS = 60_000;

/**
 * Tâche ponctuelle « live-details » (lancée par le générateur, pas par le Cron) :
 * statistiques et cotes en direct des matchs choisis, au plus 2 appels par match.
 */
export function liveDetailsJob(fixtureIds: readonly number[]): SyncJob {
  return async (ctx: SyncContext) => {
    const { data, error } = await ctx.db
      .from("live_fixtures")
      .select(
        "fixture_id, stats_fetched_at, odds_fetched_at, fixtures!inner(api_fixture_id, home:teams!fixtures_home_team_id_fkey(api_team_id), away:teams!fixtures_away_team_id_fkey(api_team_id))",
      )
      .in("fixture_id", [...fixtureIds])
      .eq("is_live", true);
    if (error) throw new Error(`lecture du direct : ${error.message}`);
    const fresh = (iso: string | null) => iso !== null && ctx.now.getTime() - new Date(iso).getTime() < LIVE_DETAILS_MAX_AGE_MS;

    for (const row of data ?? []) {
      const apiId = row.fixtures.api_fixture_id;
      const update: { stats?: Json | null; stats_fetched_at?: string; odds?: Json; odds_fetched_at?: string } = {};
      if (!fresh(row.stats_fetched_at)) {
        try {
          const res = await ctx.api.get("/fixtures/statistics", { fixture: apiId }, z.array(fixtureStatisticsItemSchema));
          update.stats = liveStatsFromApi(res.data, row.fixtures.home.api_team_id, row.fixtures.away.api_team_id);
          update.stats_fetched_at = new Date().toISOString();
        } catch (e) {
          if ((e as Error).name === "BudgetExceededError") throw e;
          ctx.error(`Statistiques du match ${row.fixture_id} : ${(e as Error).message}`);
        }
      }
      if (!fresh(row.odds_fetched_at)) {
        try {
          const res = await ctx.api.get("/odds/live", { fixture: apiId }, z.array(liveOddsItemSchema));
          update.odds = liveOddsFromApi(res.data.find((o) => o.fixture.id === apiId));
          update.odds_fetched_at = new Date().toISOString();
        } catch (e) {
          if ((e as Error).name === "BudgetExceededError") throw e;
          ctx.error(`Cotes du match ${row.fixture_id} : ${(e as Error).message}`);
        }
      }
      if (Object.keys(update).length) {
        const { error: upError } = await ctx.db.from("live_fixtures").update(update).eq("fixture_id", row.fixture_id);
        if (upError) ctx.error(`Détails du match ${row.fixture_id} : ${upError.message}`);
        else ctx.processed(1);
      }
    }
  };
}
