import "server-only";

import OpenAI from "openai";
import { z } from "zod";
import { externalText } from "@/lib/ai/context/summarize";
import { supportsTemperature } from "@/lib/ai/generate";
import { getServerEnvKeys } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { liveDetailsJob } from "@/lib/sync/jobs-live";
import { runJob, type DB } from "@/lib/sync/runner";
import type { LiveOdds, LiveStats } from "./convert";
import {
  checkExplanation,
  liveExplanationJsonSchema,
  LIVE_SYSTEM_PROMPT,
  templateExplanation,
  type LineFacts,
} from "./explain";
import { liveSelectionLabel } from "./markets";
import { displayProbability, GENERATABLE_STATUSES, runLiveModel } from "./model";

/**
 * Générateur de coupons live (orchestration, dépendances injectables pour les tests) :
 *  1. statistiques et cotes en direct rafraîchies (au plus 2 appels API par match, cache 60 s) ;
 *  2. modèle statistique → pari conseillé et probabilité (lib/live/model.ts) ;
 *  3. explication courte par l'IA, vérifiée, sinon rédigée par le code ;
 *  4. save_live_lines (SQL, service_role) : débit + enregistrement, tout ou rien.
 * Aucun débit si une étape échoue avant l'enregistrement.
 */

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

export type LiveGenerateDeps = {
  db: DB;
  refreshDetails: (fixtureIds: number[]) => Promise<void>;
  explain: (facts: LineFacts[]) => Promise<Map<string, string>>;
};

export type LiveGenerateInput = {
  userId: string;
  fixtureIds: number[];
  couponId: string | null;
  replaceLineId: string | null;
};

export type LiveGenerateResult =
  | { ok: true; couponId: string; creditsSpent: number }
  | { ok: false; code: string; message: string };

type LiveRow = {
  fixture_id: number;
  status_short: string;
  elapsed: number | null;
  extra: number | null;
  goals_home: number;
  goals_away: number;
  is_live: boolean;
  event_version: number;
  stats: unknown;
  odds: unknown;
  fixtures: { home: { name: string }; away: { name: string } };
};

export async function generateLiveLines(input: LiveGenerateInput, deps: LiveGenerateDeps = defaultDeps()): Promise<LiveGenerateResult> {
  const ids = [...new Set(input.fixtureIds)];
  try {
    await deps.refreshDetails(ids);
  } catch (error) {
    // Statistiques ou cotes indisponibles : le modèle travaille sur le score et le temps restant.
    console.error("[live] détails indisponibles :", (error as Error).message);
  }

  const [{ data: rows, error }, { data: reds, error: redError }] = await Promise.all([
    deps.db
      .from("live_fixtures")
      .select(
        "fixture_id, status_short, elapsed, extra, goals_home, goals_away, is_live, event_version, stats, odds, fixtures!inner(home:teams!fixtures_home_team_id_fkey(name), away:teams!fixtures_away_team_id_fkey(name))",
      )
      .in("fixture_id", ids),
    deps.db.from("live_events").select("fixture_id, team_side").in("fixture_id", ids).eq("kind", "red_card"),
  ]);
  if (error || redError) return { ok: false, code: "UNAVAILABLE", message: "Le direct est momentanément indisponible. Réessayez." };

  const byId = new Map((rows as LiveRow[] | null ?? []).map((r) => [r.fixture_id, r]));
  const facts: LineFacts[] = [];
  const drafts: Record<string, unknown>[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || !row.is_live) {
      return { ok: false, code: "LIVE_CLOSED", message: "Un des matchs choisis n'est plus en direct. Aucun crédit n'a été débité." };
    }
    if (!(GENERATABLE_STATUSES as readonly string[]).includes(row.status_short)) {
      return {
        ok: false,
        code: "LIVE_CLOSED",
        message: "Un des matchs est en prolongation ou interrompu : le temps réglementaire est terminé. Aucun crédit n'a été débité.",
      };
    }
    const redHome = (reds ?? []).filter((r) => r.fixture_id === id && r.team_side === "home").length;
    const redAway = (reds ?? []).filter((r) => r.fixture_id === id && r.team_side === "away").length;
    const stats: LiveStats | null = liveStatsSchema.parse(row.stats);
    const odds: LiveOdds = liveOddsSchema.parse(row.odds ?? {});
    const model = runLiveModel({
      status: row.status_short,
      elapsed: row.elapsed,
      extra: row.extra,
      goalsHome: row.goals_home,
      goalsAway: row.goals_away,
      redHome,
      redAway,
      stats,
      odds,
    });
    const home = externalText(row.fixtures.home.name, 60);
    const away = externalText(row.fixtures.away.name, 60);
    const probability = displayProbability(model.pick.probability);
    const fact: LineFacts = {
      key: String(id),
      home,
      away,
      minute: row.elapsed,
      status: row.status_short,
      goalsHome: row.goals_home,
      goalsAway: row.goals_away,
      minutesLeft: model.minutesLeft,
      redHome,
      redAway,
      stats,
      pickLabel: liveSelectionLabel(model.pick.market, model.pick.selection, home, away),
      probability,
    };
    facts.push(fact);
    drafts.push({
      fixture_id: id,
      market: model.pick.market,
      selection: model.pick.selection,
      probability,
      odd: model.pick.odd,
      minute_at: row.elapsed,
      score_home_at: row.goals_home,
      score_away_at: row.goals_away,
      event_version_at: row.event_version,
    });
  }

  let texts = new Map<string, string>();
  try {
    texts = await deps.explain(facts);
  } catch (error) {
    console.error("[live] explication IA indisponible :", (error as Error).message);
  }
  const lines = drafts.map((draft, i) => {
    const fact = facts[i]!;
    return { ...draft, explanation: checkExplanation(texts.get(fact.key), fact) ?? templateExplanation(fact) };
  });

  const { data, error: saveError } = await deps.db.rpc("save_live_lines", {
    p_user_id: input.userId,
    p_coupon_id: input.couponId,
    p_lines: lines,
    ...(input.replaceLineId ? { p_replace_line_id: input.replaceLineId } : {}),
  });
  if (saveError) return { ok: false, code: "UNAVAILABLE", message: "Enregistrement impossible. Aucun crédit n'a été débité." };
  const saved = data as { ok?: boolean; code?: string; message?: string; coupon_id?: string; credits_spent?: number } | null;
  if (!saved?.ok || !saved.coupon_id) {
    return { ok: false, code: saved?.code ?? "UNAVAILABLE", message: saved?.message ?? "Enregistrement impossible." };
  }
  return { ok: true, couponId: saved.coupon_id, creditsSpent: saved.credits_spent ?? 0 };
}

// ----------------------------------------------------------------------------
// Dépendances réelles
// ----------------------------------------------------------------------------
const explanationsSchema = z.object({ lines: z.array(z.object({ key: z.string(), explanation: z.string() })) });

export const LIVE_OPENAI_TIMEOUT_MS = 20_000;

async function explainWithOpenAI(facts: LineFacts[]): Promise<Map<string, string>> {
  const env = getServerEnvKeys(["OPENAI_API_KEY", "OPENAI_MODEL"]);
  const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
  const payload = facts.map((f) => ({
    key: f.key,
    match: `${f.home} - ${f.away}`,
    statut: f.status === "HT" ? "mi-temps" : f.status === "1H" ? "1re mi-temps" : "2e mi-temps",
    minute: f.minute,
    score: `${f.goalsHome}-${f.goalsAway}`,
    minutes_restantes_environ: Math.round(f.minutesLeft),
    cartons_rouges: { domicile: f.redHome, exterieur: f.redAway },
    statistiques: f.stats ?? "indisponibles",
    pari_conseille: f.pickLabel,
  }));
  const completion = await client.chat.completions.create(
    {
      model: env.OPENAI_MODEL,
      messages: [
        { role: "system", content: LIVE_SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(payload) },
      ],
      ...(supportsTemperature(env.OPENAI_MODEL) ? { temperature: 0.3 } : {}),
      response_format: {
        type: "json_schema",
        json_schema: { name: "live_coupon_explanations", strict: true, schema: liveExplanationJsonSchema() },
      },
    },
    { timeout: LIVE_OPENAI_TIMEOUT_MS },
  );
  const content = completion.choices[0]?.message?.content;
  const parsed = explanationsSchema.safeParse(content ? JSON.parse(content) : null);
  if (!parsed.success) return new Map();
  return new Map(parsed.data.lines.map((l) => [l.key, l.explanation]));
}

function defaultDeps(): LiveGenerateDeps {
  const db = createAdminClient();
  return {
    db,
    refreshDetails: async (fixtureIds) => {
      await runJob("live-details", liveDetailsJob(fixtureIds), { db, timeBudgetMs: 25_000 });
    },
    explain: explainWithOpenAI,
  };
}
