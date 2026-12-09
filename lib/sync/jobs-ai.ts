import "server-only";

import { buildMatchContext } from "@/lib/ai/context/build";
import { generateForFixture } from "@/lib/ai/pipeline";
import { chunk } from "@/lib/api-football/convert";
import { getServerEnvKeys } from "@/lib/env";
import { MIN_TIME_FOR_CALL_MS, startOfUtcDay, type SyncContext } from "./runner";

/**
 * Tâches du moteur IA (section 7) : build-contexts et generate-predictions,
 * toutes les heures. Aucune régénération automatique d'un match qui a déjà
 * des pronostics.
 */

export const BUILD_CONTEXTS_MAX_PER_RUN = 10;
export const GENERATION_BATCH_SIZE = 5;
/** Un match qui a échoué 2 fois aujourd'hui n'est plus retenté avant demain. */
export const MAX_FAILED_ATTEMPTS_PER_DAY = 2;

async function predictionWindowHours(ctx: SyncContext): Promise<number> {
  const { data } = await ctx.db.from("app_settings").select("value").eq("key", "prediction_window_hours").maybeSingle();
  const hours = Number(data?.value);
  return Number.isFinite(hours) && hours > 0 ? hours : 48;
}

/**
 * « Grands championnats » : compétitions dont l'ordre d'affichage est
 * inférieur à ce seuil (5 grands championnats, coupes d'Europe et de la CAF,
 * Saudi Pro League, Ligue des nations). Modifier l'ordre d'affichage dans
 * l'administration suffit à faire entrer ou sortir une compétition.
 */
export const MAJOR_COMPETITION_MAX_SORT_ORDER = 130;
/** Matchs lus dans la fenêtre avant le tri par priorité (week-end chargé ≈ 400 en 48 h). */
export const CANDIDATES_LIMIT = 600;

type Candidate = { id: number; kickoff_at: string; sort_order: number };

/** Grands championnats d'abord, puis par heure de coup d'envoi (pure, testée). */
export function prioritizeCandidates(candidates: readonly Candidate[]): number[] {
  const tier = (c: Candidate) => (c.sort_order < MAJOR_COMPETITION_MAX_SORT_ORDER ? 0 : 1);
  return [...candidates]
    .sort((a, b) => tier(a) - tier(b) || Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.id - b.id)
    .map((c) => c.id);
}

/** Matchs publiés, compétition active, non commencés, dans la fenêtre de génération, par priorité. */
async function upcomingCandidates(ctx: SyncContext, windowHours: number) {
  const until = new Date(ctx.now.getTime() + windowHours * 3600 * 1000).toISOString();
  const { data, error } = await ctx.db
    .from("fixtures")
    .select("id, kickoff_at, competitions!inner(is_active, sort_order)")
    .eq("is_published", true)
    .eq("competitions.is_active", true)
    .in("status_short", ["NS", "TBD"])
    .gt("kickoff_at", ctx.now.toISOString())
    .lte("kickoff_at", until)
    .order("kickoff_at")
    .limit(CANDIDATES_LIMIT);
  if (error) throw new Error(`matchs candidats : ${error.message}`);
  return prioritizeCandidates((data ?? []).map((row) => ({ id: row.id, kickoff_at: row.kickoff_at, sort_order: row.competitions.sort_order })));
}

/** Lecture `fixture_id in (...)` découpée (URL PostgREST raisonnable). */
async function fixtureIdsIn(ctx: SyncContext, table: "match_contexts" | "predictions", ids: number[]): Promise<Set<number>> {
  const found = new Set<number>();
  for (const batch of chunk(ids, 200)) {
    const { data, error } = await ctx.db.from(table).select("fixture_id").in("fixture_id", batch);
    if (error) throw new Error(`${table} : ${error.message}`);
    for (const row of data ?? []) found.add(row.fixture_id);
  }
  return found;
}

// ----------------------------------------------------------------------------
// build-contexts : dossiers des matchs de la fenêtre qui n'en ont pas (2 appels / match au plus)
// ----------------------------------------------------------------------------
export async function buildContexts(ctx: SyncContext): Promise<void> {
  const windowHours = await predictionWindowHours(ctx);
  const candidates = await upcomingCandidates(ctx, windowHours);
  if (candidates.length === 0) {
    ctx.details.pending = 0;
    return;
  }

  const done = await fixtureIdsIn(ctx, "match_contexts", candidates);
  const todo = candidates.filter((id) => !done.has(id));
  ctx.details.pending = todo.length;

  for (const fixtureId of todo.slice(0, BUILD_CONTEXTS_MAX_PER_RUN)) {
    if (ctx.timeLeft() < 2 * MIN_TIME_FOR_CALL_MS) {
      ctx.error("Temps limite atteint : dossiers restants reportés à la prochaine exécution.");
      break;
    }
    try {
      await buildMatchContext(ctx.db, ctx.api, fixtureId);
      ctx.processed(1);
    } catch (e) {
      if ((e as Error).name === "BudgetExceededError") throw e;
      ctx.error(`Dossier du match ${fixtureId} : ${(e as Error).message}`);
    }
  }
}

// ----------------------------------------------------------------------------
// generate-predictions : par lots de 5, dans la limite quotidienne AI_DAILY_GENERATION_LIMIT
// ----------------------------------------------------------------------------
export async function generatePredictions(ctx: SyncContext): Promise<void> {
  const env = getServerEnvKeys(["OPENAI_API_KEY", "OPENAI_MODEL", "AI_DAILY_GENERATION_LIMIT"]);

  // Matchs déjà analysés aujourd'hui (succès ou échec) : limite quotidienne.
  const { data: runsToday, error: runsError } = await ctx.db
    .from("ai_generation_runs")
    .select("fixture_id, status")
    .gte("created_at", startOfUtcDay(ctx.now));
  if (runsError) throw new Error(`ai_generation_runs : ${runsError.message}`);
  const analyzedToday = new Set((runsToday ?? []).map((r) => r.fixture_id));
  const failures = new Map<number, number>();
  for (const r of runsToday ?? []) {
    if (r.status === "failed" && r.fixture_id !== null) failures.set(r.fixture_id, (failures.get(r.fixture_id) ?? 0) + 1);
  }
  const remaining = env.AI_DAILY_GENERATION_LIMIT - analyzedToday.size;
  ctx.details.dailyLimit = env.AI_DAILY_GENERATION_LIMIT;
  ctx.details.analyzedToday = analyzedToday.size;
  if (remaining <= 0) {
    ctx.error(`Limite quotidienne de générations atteinte (${env.AI_DAILY_GENERATION_LIMIT}).`);
    return;
  }

  // Matchs à venir avec dossier mais sans aucun pronostic.
  const windowHours = await predictionWindowHours(ctx);
  const candidates = await upcomingCandidates(ctx, windowHours);
  if (candidates.length === 0) return;
  const [withContext, withPredictions] = await Promise.all([
    fixtureIdsIn(ctx, "match_contexts", candidates),
    fixtureIdsIn(ctx, "predictions", candidates),
  ]);

  const todo = candidates
    .filter((id) => withContext.has(id) && !withPredictions.has(id))
    .filter((id) => (failures.get(id) ?? 0) < MAX_FAILED_ATTEMPTS_PER_DAY)
    .slice(0, Math.min(GENERATION_BATCH_SIZE, remaining));
  ctx.details.pending = todo.length;

  for (const fixtureId of todo) {
    const left = ctx.timeLeft();
    if (left < 20_000) {
      ctx.error("Temps limite atteint : générations restantes reportées à la prochaine exécution.");
      break;
    }
    const result = await generateForFixture(ctx.db, fixtureId, {
      mode: "initial",
      timeoutMs: Math.min(60_000, left - 8_000),
      openai: { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL },
    });
    if (result.ok) ctx.processed(1);
    else ctx.error(`Match ${fixtureId} : ${result.error}${result.errors.length ? ` (${result.errors.join(" ; ")})` : ""}`);
  }
}
