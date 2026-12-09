import "server-only";

import OpenAI from "openai";
import { z } from "zod";
import { buildMatchContext } from "@/lib/ai/context/build";
import { externalText, type MatchSummary } from "@/lib/ai/context/summarize";
import { supportsTemperature } from "@/lib/ai/generate";
import { estimateCostUsd } from "@/lib/ai/pricing";
import { COMBO_SUMMARY_SYSTEM_PROMPT_V1, comboSummaryJsonSchema } from "@/lib/ai/prompts/combo-v1";
import { getServerEnvKeys } from "@/lib/env";
import { liveDetailsJob } from "@/lib/sync/jobs-live";
import { runJob, type DB } from "@/lib/sync/runner";
import type { Json } from "@/types/database";
import { liveFingerprint, prematchFingerprint } from "./fingerprint";
import { generateLiveLeg, type LiveLegState } from "./legs/live";
import { generatePrematchLeg, type AiCall } from "./legs/prematch";
import type { ComboRunDeps, LegMetrics, RunSettings } from "./run";
import { ComboLegError, type LegOutput, type LoadedLeg, type RunLeg, type StoredLeg } from "./types";

/**
 * Dépendances réelles du moteur (clé secrète, serveur uniquement) : base Supabase,
 * API-Football (dossiers manquants, statistiques du direct) et OpenAI.
 */

export const STORED_LEG_COLUMNS =
  "id, fixture_id, mode, status, market, selection, selection_label, probability, confidence, risk, reasoning, alternative, credits_charged, refunded_at, error";

const teamStatsSchema = z.object({
  shotsOnTarget: z.number().nullable(),
  shots: z.number().nullable(),
  possession: z.number().nullable(),
  corners: z.number().nullable(),
  redCards: z.number().nullable(),
  xg: z.number().nullable(),
});
const liveStatsSchema = z.object({ home: teamStatsSchema, away: teamStatsSchema }).nullable().catch(null);
const liveOddsSchema = z.record(z.string(), z.number()).catch({});

type FixtureInfo = { id: number; competition_id: number; kickoff_at: string; home: { name: string }; away: { name: string } };

async function fixtureInfo(db: DB, fixtureId: number): Promise<FixtureInfo> {
  const { data, error } = await db
    .from("fixtures")
    .select("id, competition_id, kickoff_at, home:teams!fixtures_home_team_id_fkey(name), away:teams!fixtures_away_team_id_fkey(name)")
    .eq("id", fixtureId)
    .single();
  if (error || !data) throw new ComboLegError("FIXTURE_UNAVAILABLE", "Match introuvable.", true);
  return data as unknown as FixtureInfo;
}

/** Matchs en attente d'une version, avec les catégories du lot qui a payé. */
export async function loadRunLegs(db: DB, versionId: string): Promise<RunLeg[]> {
  const { data, error } = await db
    .from("combo_version_legs")
    .select("id, fixture_id, position, mode, forced_market, ai_level, subscription:subscriptions(categories)")
    .eq("version_id", versionId)
    .eq("status", "pending")
    .order("position");
  if (error) throw new Error(`lecture de la version : ${error.message}`);
  return (data ?? []).map((row) => ({
    legId: row.id,
    fixtureId: row.fixture_id,
    position: row.position,
    mode: row.mode === "live" ? "live" : "prematch",
    forcedMarket: row.forced_market,
    aiLevel: row.ai_level ?? "essential",
    categories: (row.subscription as { categories: string[] } | null)?.categories ?? ["classic"],
  }));
}

export async function loadRunSettings(db: DB, budgetMs: number): Promise<RunSettings> {
  const { data } = await db.from("combo_settings").select("*").eq("id", true).single();
  return {
    legTimeoutPrematchMs: data?.leg_timeout_prematch_ms ?? 25_000,
    legTimeoutLiveMs: data?.leg_timeout_live_ms ?? 12_000,
    cacheTtlPrematchS: data?.cache_ttl_prematch_s ?? 1_800,
    cacheTtlLiveS: data?.cache_ttl_live_s ?? 45,
    budgetMs,
  };
}

/**
 * Préparation commune (avant l'exécution en parallèle) : dossiers manquants construits
 * (≈ 2 appels API par match) et statistiques / cotes du direct rafraîchies (cache 60 s).
 * Une erreur ici n'arrête rien : chaque match échouera proprement (et sera remboursé).
 */
export async function prepareLegs(db: DB, legs: RunLeg[], timeBudgetMs: number): Promise<void> {
  const prematch = legs.filter((l) => l.mode === "prematch").map((l) => l.fixtureId);
  const live = legs.filter((l) => l.mode === "live").map((l) => l.fixtureId);
  const tasks: Promise<unknown>[] = [];
  if (prematch.length) {
    tasks.push(
      (async () => {
        const { data } = await db.from("match_contexts").select("fixture_id").in("fixture_id", prematch);
        const have = new Set((data ?? []).map((r) => r.fixture_id));
        const missing = prematch.filter((id) => !have.has(id));
        if (!missing.length) return;
        await runJob(
          "combo-dossiers",
          async (ctx) => {
            const results = await Promise.allSettled(missing.map((id) => buildMatchContext(ctx.db, ctx.api, id)));
            results.forEach((r, i) => (r.status === "fulfilled" ? ctx.processed(1) : ctx.error(`Dossier ${missing[i]} : ${(r.reason as Error).message}`)));
          },
          { db, timeBudgetMs },
        );
      })(),
    );
  }
  if (live.length) tasks.push(runJob("combo-live-details", liveDetailsJob(live), { db, timeBudgetMs }));
  const settled = await Promise.allSettled(tasks);
  for (const s of settled) if (s.status === "rejected") console.error("[combo] préparation :", (s.reason as Error).message);
}

function openAiCall(): AiCall {
  const env = getServerEnvKeys(["OPENAI_API_KEY", "OPENAI_MODEL"]);
  const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
  return async (req) => {
    const completion = await client.chat.completions.create(
      {
        model: env.OPENAI_MODEL,
        messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }, ...(req.history ?? [])],
        ...(supportsTemperature(env.OPENAI_MODEL) ? { temperature: 0.3 } : {}),
        response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
      },
      { timeout: Math.max(req.timeoutMs, 1_000) },
    );
    const choice = completion.choices[0];
    if (choice?.message?.refusal) throw new ComboLegError("AI_REFUSED", "Refus du modèle.", false);
    const inputTokens = completion.usage?.prompt_tokens ?? 0;
    const outputTokens = completion.usage?.completion_tokens ?? 0;
    return {
      content: choice?.message?.content ?? null,
      inputTokens,
      outputTokens,
      costUsd: estimateCostUsd(env.OPENAI_MODEL, inputTokens, outputTokens),
    };
  };
}

function resultPayload(output: LegOutput, loaded: LoadedLeg, metrics: LegMetrics): Json {
  return {
    market: output.market,
    selection: output.selection,
    selection_label: output.selectionLabel.slice(0, 120),
    probability: output.probability,
    confidence: output.confidence,
    risk: output.risk,
    reasoning: output.reasoning.slice(0, 1200),
    alternative: output.alternative
      ? {
          market: output.alternative.market,
          selection: output.alternative.selection,
          selection_label: output.alternative.selectionLabel.slice(0, 120),
          probability: output.alternative.probability,
        }
      : null,
    data_snapshot: { ...loaded.snapshot, fingerprint: loaded.fingerprint, event_version: loaded.eventVersion, data_gaps: output.dataGaps } as Json,
    metrics: {
      latency_ms: metrics.latencyMs,
      cache_hit: metrics.cacheHit,
      retries: metrics.retries,
      tokens_in: metrics.tokensIn,
      tokens_out: metrics.tokensOut,
      cost_usd: metrics.costUsd,
    },
  };
}

export function createComboDeps(db: DB): ComboRunDeps {
  let ai: AiCall | null = null;
  const getAi = () => (ai ??= openAiCall());

  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),

    async loadLeg(leg) {
      const fx = await fixtureInfo(db, leg.fixtureId);
      const teams = { home: externalText(fx.home.name, 60), away: externalText(fx.away.name, 60) };
      const base = { teams, label: `${teams.home} – ${teams.away}`, competitionId: fx.competition_id, kickoffAt: fx.kickoff_at };

      if (leg.mode === "prematch") {
        const { data } = await db
          .from("match_contexts")
          .select("summary, updated_at")
          .eq("fixture_id", leg.fixtureId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!data) throw new ComboLegError("NO_DOSSIER", "Dossier du match indisponible.", false);
        const summary = data.summary as unknown as MatchSummary;
        const injuries = (summary.home?.absences?.length ?? 0) + (summary.away?.absences?.length ?? 0);
        const fingerprint = prematchFingerprint({
          contextUpdatedAt: data.updated_at,
          lineupsAvailable: false,
          injuriesCount: injuries,
          odds: null,
          kickoffAt: fx.kickoff_at,
        });
        return { ...base, fingerprint, eventVersion: null, snapshot: { context_updated_at: data.updated_at, kickoff_at: fx.kickoff_at }, payload: summary };
      }

      const [{ data: live }, { data: reds }] = await Promise.all([
        db
          .from("live_fixtures")
          .select("status_short, elapsed, extra, goals_home, goals_away, is_live, event_version, stats, odds")
          .eq("fixture_id", leg.fixtureId)
          .maybeSingle(),
        db.from("live_events").select("team_side").eq("fixture_id", leg.fixtureId).eq("kind", "red_card"),
      ]);
      if (!live || !live.is_live) throw new ComboLegError("LIVE_CLOSED", "Le match n'est plus en direct.", false);
      const state: LiveLegState = {
        status: live.status_short,
        elapsed: live.elapsed,
        extra: live.extra,
        goalsHome: live.goals_home,
        goalsAway: live.goals_away,
        redHome: (reds ?? []).filter((r) => r.team_side === "home").length,
        redAway: (reds ?? []).filter((r) => r.team_side === "away").length,
        stats: liveStatsSchema.parse(live.stats),
        odds: liveOddsSchema.parse(live.odds ?? {}),
      };
      return {
        ...base,
        fingerprint: liveFingerprint({ eventVersion: live.event_version, status: live.status_short, minute: live.elapsed }),
        eventVersion: live.event_version,
        snapshot: {
          status: live.status_short,
          minute: live.elapsed,
          score_home: live.goals_home,
          score_away: live.goals_away,
        },
        payload: state,
      };
    },

    async generate(leg, loaded, timeoutMs) {
      if (leg.mode === "live") return generateLiveLeg(loaded.payload as LiveLegState, loaded.teams, leg.forcedMarket);
      return generatePrematchLeg(
        { summary: loaded.payload as MatchSummary, teams: loaded.teams, categories: leg.categories, forcedMarket: leg.forcedMarket },
        getAi(),
        timeoutMs,
      );
    },

    async claimCache(key, fixtureId, pendingS) {
      const { data, error } = await db.rpc("claim_combo_cache", { p_key: key, p_fixture_id: fixtureId, p_pending_s: pendingS });
      if (error) return { state: "claimed" }; // cache indisponible : on génère sans lui
      const r = data as { state?: string; output?: unknown } | null;
      if (r?.state === "hit") return { state: "hit", output: r.output };
      if (r?.state === "busy") return { state: "busy" };
      return { state: "claimed" };
    },
    async fillCache(key, output, ttlS) {
      // Contenu seul : les jetons et le coût appartiennent à la version qui a payé l'appel.
      const content = { ...output, tokensIn: 0, tokensOut: 0, costUsd: 0 };
      await db.rpc("fill_combo_cache", { p_key: key, p_output: content as unknown as Json, p_ttl_s: ttlS });
    },
    async releaseCache(key) {
      await db.rpc("release_combo_cache", { p_key: key });
    },

    async completeLeg(legId, output, loaded, metrics) {
      const { data, error } = await db.rpc("complete_combo_leg", { p_leg_id: legId, p_result: resultPayload(output, loaded, metrics) });
      if (error) throw new ComboLegError("SAVE_FAILED", `Enregistrement impossible : ${error.message}`, true);
      const r = data as { ok?: boolean; code?: string; reason?: string } | null;
      if (!r?.ok) return { ok: false, code: r?.code ?? "SAVE_FAILED", reason: r?.reason };
      const { data: row, error: readError } = await db.from("combo_version_legs").select(STORED_LEG_COLUMNS).eq("id", legId).single();
      if (readError || !row) throw new ComboLegError("SAVE_FAILED", "Relecture impossible.", false);
      return { ok: true, leg: row as unknown as StoredLeg };
    },
    async failLeg(legId, code, status, metrics) {
      const { data, error } = await db.rpc("fail_combo_leg", {
        p_leg_id: legId,
        p_error: code,
        p_status: status,
        p_metrics: {
          latency_ms: metrics.latencyMs,
          retries: metrics.retries,
          tokens_in: metrics.tokensIn,
          tokens_out: metrics.tokensOut,
          cost_usd: metrics.costUsd,
        },
      });
      if (error) throw new Error(`fail_combo_leg : ${error.message}`);
      return Number((data as { refunded?: number } | null)?.refunded ?? 0);
    },
    async finishVersion(versionId, summary, metrics) {
      const { data, error } = await db.rpc("finish_combo_version", {
        p_version_id: versionId,
        p_summary: (summary ?? null) as Json,
        p_metrics: {
          latency_ms: metrics.latencyMs,
          first_leg_ms: metrics.firstLegMs,
          tokens_in: metrics.tokensIn,
          tokens_out: metrics.tokensOut,
          cost_usd: metrics.costUsd,
          cache_hits: metrics.cacheHits,
        },
      });
      if (error) throw new Error(`finish_combo_version : ${error.message}`);
      const r = data as { status?: string; credits_refunded?: number } | null;
      return { status: r?.status ?? "failed", creditsRefunded: Number(r?.credits_refunded ?? 0) };
    },

    async writeSummaryText(summary, legs, timeoutMs) {
      const response = await getAi()({
        system: COMBO_SUMMARY_SYSTEM_PROMPT_V1,
        user: JSON.stringify({
          chiffres: {
            nombre_de_matchs: summary.legs,
            probabilite_combinee_pct: summary.combinedProbability,
            confiance_pct: summary.confidence,
            risque: summary.risk,
            maillon_faible: summary.weakest,
            alternative_plus_prudente: summary.saferAlternative,
            donnees_manquantes: summary.dataGaps,
          },
          matchs: legs.map((l) => ({ match: l.label, pari: l.selectionLabel, probabilite_pct: l.probability })),
        }),
        schemaName: "combo_summary",
        schema: comboSummaryJsonSchema(),
        timeoutMs,
      });
      let text: string | null = null;
      try {
        const parsed = z.object({ text: z.string() }).safeParse(response.content ? JSON.parse(response.content) : null);
        text = parsed.success ? parsed.data.text : null;
      } catch {
        text = null;
      }
      return { text, tokensIn: response.inputTokens, tokensOut: response.outputTokens, costUsd: response.costUsd };
    },
  };
}
