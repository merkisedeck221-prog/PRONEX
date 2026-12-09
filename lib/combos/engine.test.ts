import { describe, expect, it } from "vitest";
import type { MatchSummary } from "@/lib/ai/context/summarize";
import { generateLiveLeg } from "./legs/live";
import { dossierGaps, generatePrematchLeg, validatePrematchAnswer, type AiCall } from "./legs/prematch";
import { allowedPrematchMarkets, isValidPrematchSelection, liveMarketFor } from "./markets";
import { isRetryable, runComboVersion, TimeoutError, type ComboRunDeps, type RunSettings } from "./run";
import { ComboLegError, type ComboEvent, type LegOutput, type LoadedLeg, type RunLeg } from "./types";

const summary = {
  match: { competition: "Ligue test", round: null, kickoff_utc: "2026-12-10T19:00:00Z", venue: null, is_neutral_venue: false, competition_type: "league" },
  home: { name: "Alpha", rank: 2, points: 30, played: 14, goals_for: 25, goals_against: 10, last5: "WWDWW", avg_goals_for: 1.8, avg_goals_against: 0.7, absences: [] },
  away: { name: "Beta", rank: 15, points: 12, played: 14, goals_for: 12, goals_against: 26, last5: "LLDLW", avg_goals_for: 0.9, avg_goals_against: 1.9, absences: [] },
  head_to_head: [],
  provider_prediction: null,
  data_quality: { has_standings: true, h2h_count: 0, is_friendly: false },
} as unknown as MatchSummary;

const teams = { home: "Alpha", away: "Beta" };

const goodAnswer = {
  market: "DOUBLE_CHANCE",
  selection: "1N",
  probability: 78,
  confidence: 70,
  risk: "low",
  reasoning: "Alpha est deuxième et invaincu à domicile. Beta encaisse près de deux buts par match.",
  alternative: { market: "OVER_UNDER_1_5", selection: "OVER", probability: 82 },
  data_gaps: [],
};

describe("marchés", () => {
  it("l'IA ne choisit que dans les catégories du lot ; un marché imposé est seul", () => {
    expect(allowedPrematchMarkets(["classic"], null)).not.toContain("EXACT_SCORE");
    expect(allowedPrematchMarkets(["classic", "premium"], null)).toContain("EXACT_SCORE");
    expect(allowedPrematchMarkets(["classic"], "BTTS")).toEqual(["BTTS"]);
    expect(isValidPrematchSelection("EXACT_SCORE", "2-1")).toBe(true);
    expect(isValidPrematchSelection("EXACT_SCORE", "2:1")).toBe(false);
    expect(isValidPrematchSelection("COMBO", "x")).toBe(false);
    expect(liveMarketFor("OVER_UNDER_2_5")).toBe("TOTAL_GOALS");
    expect(liveMarketFor("EXACT_SCORE")).toBeNull();
  });
});

describe("pronostic avant-match", () => {
  const input = { summary, teams, categories: ["classic"], forcedMarket: null };

  it("réponse valide : libellés, alternative plus sûre, bornes", () => {
    const r = validatePrematchAnswer(goodAnswer, input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output.selectionLabel).toBe("Victoire d'Alpha ou match nul");
    expect(r.output.alternative?.selectionLabel).toBe("Plus de 1,5 but");
    expect(r.output.risk).toBe("low");
  });

  it("refuse un marché hors catégorie, une sélection invalide, une promesse de gain", () => {
    expect(validatePrematchAnswer({ ...goodAnswer, market: "EXACT_SCORE", selection: "2-0" }, input).ok).toBe(false);
    expect(validatePrematchAnswer({ ...goodAnswer, selection: "1X" }, input).ok).toBe(false);
    expect(validatePrematchAnswer({ ...goodAnswer, reasoning: "Victoire garantie pour Alpha, aucun doute possible ici." }, input).ok).toBe(false);
    expect(validatePrematchAnswer({ ...goodAnswer, probability: 100 }, input).ok).toBe(false);
    expect(validatePrematchAnswer("texte", input).ok).toBe(false);
  });

  it("marché imposé respecté ; alternative moins sûre ignorée ; données manquantes plafonnent la confiance", () => {
    const forced = { ...input, forcedMarket: "BTTS" };
    expect(validatePrematchAnswer(goodAnswer, forced).ok).toBe(false);
    const r = validatePrematchAnswer(
      { ...goodAnswer, market: "BTTS", selection: "NO", probability: 60, confidence: 88, alternative: { market: "BTTS", selection: "YES", probability: 40 } },
      forced,
    );
    expect(r.ok && r.output.alternative).toBeNull();
    const gapped = { ...input, summary: { ...summary, data_quality: { has_standings: false, h2h_count: 0, is_friendly: false } } as MatchSummary };
    expect(dossierGaps(gapped.summary)).toContain("classement");
    const g = validatePrematchAnswer({ ...goodAnswer, confidence: 88 }, gapped);
    expect(g.ok && g.output.confidence).toBe(60);
    expect(g.ok && g.output.risk).toBe("medium");
  });

  it("UN nouvel essai avec les erreurs, puis échec non facturable", async () => {
    let calls = 0;
    const ai: AiCall = async (req) => {
      calls += 1;
      if (calls === 1) return { content: JSON.stringify({ ...goodAnswer, market: "HT_FT" }), inputTokens: 100, outputTokens: 20, costUsd: 0.001 };
      expect(req.history?.at(-1)?.content).toContain("non autorisé");
      return { content: JSON.stringify(goodAnswer), inputTokens: 120, outputTokens: 30, costUsd: 0.001 };
    };
    const out = await generatePrematchLeg(input, ai, 20_000);
    expect(calls).toBe(2);
    expect(out.tokensIn).toBe(220);
    const bad: AiCall = async () => ({ content: "{}", inputTokens: 1, outputTokens: 1, costUsd: 0 });
    await expect(generatePrematchLeg(input, bad, 20_000)).rejects.toMatchObject({ code: "INVALID_AI" });
  });
});

describe("pronostic en direct", () => {
  const state = { status: "2H", elapsed: 70, extra: null, goalsHome: 1, goalsAway: 0, redHome: 0, redAway: 0, stats: null, odds: {} };

  it("probabilité du modèle, explication du code, aucun coût d'IA", () => {
    const out = generateLiveLeg(state, teams, null);
    expect(out.probability).toBeGreaterThanOrEqual(1);
    expect(out.probability).toBeLessThanOrEqual(99);
    expect(out.costUsd).toBe(0);
    expect(out.reasoning).toContain("Alpha 1-0 Beta");
    expect(out.dataGaps).toContain("statistiques en direct");
    expect(out.confidence).toBeLessThanOrEqual(60);
    if (out.alternative) expect(out.alternative.probability).toBeGreaterThan(out.probability);
  });

  it("marché imposé ; temps réglementaire terminé refusé", () => {
    expect(generateLiveLeg(state, teams, "BTTS").market).toBe("BTTS");
    expect(() => generateLiveLeg({ ...state, status: "ET" }, teams, null)).toThrow(ComboLegError);
  });
});

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------
const settings: RunSettings = { legTimeoutPrematchMs: 400, legTimeoutLiveMs: 200, cacheTtlPrematchS: 60, cacheTtlLiveS: 10, budgetMs: 2_000 };

function output(probability: number): LegOutput {
  return {
    market: "MATCH_RESULT",
    selection: "1",
    selectionLabel: "Victoire",
    probability,
    confidence: 60,
    risk: "medium",
    reasoning: "Raisonnement de test assez long.",
    alternative: null,
    dataGaps: [],
    tokensIn: 100,
    tokensOut: 50,
    costUsd: 0.002,
  };
}

function leg(i: number, mode: "prematch" | "live" = "prematch"): RunLeg {
  return { legId: `leg-${i}`, fixtureId: i, position: i, mode, forcedMarket: null, aiLevel: "expert", categories: ["classic"] };
}

function fakeDeps(over: Partial<ComboRunDeps> = {}) {
  const cache = new Map<string, { state: "pending" | "ready"; output?: LegOutput }>();
  const failed: { legId: string; code: string; status: string }[] = [];
  const completed: string[] = [];
  let finished: { summary: Record<string, unknown> | null } | null = null;
  const deps: ComboRunDeps = {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    loadLeg: async (l): Promise<LoadedLeg> => ({
      fingerprint: `fp-${l.fixtureId}`,
      teams,
      label: `Match ${l.fixtureId}`,
      competitionId: l.fixtureId,
      kickoffAt: "2026-12-10T19:00:00Z",
      eventVersion: null,
      snapshot: {},
      payload: null,
    }),
    generate: async () => output(70),
    claimCache: async (key) => {
      const row = cache.get(key);
      if (row?.state === "ready") return { state: "hit", output: row.output };
      if (row?.state === "pending") return { state: "busy" };
      cache.set(key, { state: "pending" });
      return { state: "claimed" };
    },
    fillCache: async (key, out) => void cache.set(key, { state: "ready", output: out }),
    releaseCache: async (key) => void cache.delete(key),
    completeLeg: async (legId) => {
      completed.push(legId);
      return { ok: true, leg: { id: legId } as never };
    },
    failLeg: async (legId, code, status) => {
      failed.push({ legId, code, status });
      return 6;
    },
    finishVersion: async (_id, s) => {
      finished = { summary: s };
      return { status: failed.length === 0 ? "succeeded" : completed.length ? "partial" : "failed", creditsRefunded: failed.length * 6 };
    },
    ...over,
  };
  return { deps, cache, failed, completed, finished: () => finished };
}

async function run(legs: RunLeg[], deps: ComboRunDeps) {
  const events: ComboEvent[] = [];
  const outcome = await runComboVersion({ versionId: "v1", legs, settings, onEvent: (e) => events.push(e) }, deps);
  return { outcome, events };
}

describe("orchestration", () => {
  it("matchs en parallèle : durée ≈ le plus lent, pas la somme", async () => {
    const f = fakeDeps({ generate: async () => (await new Promise((r) => setTimeout(r, 120)), output(70)) });
    const t = Date.now();
    const { outcome, events } = await run([leg(1), leg(2), leg(3), leg(4)], f.deps);
    expect(Date.now() - t).toBeLessThan(400);
    expect(outcome.status).toBe("succeeded");
    expect(events.filter((e) => e.type === "leg_done")).toHaveLength(4);
    expect(events.at(-1)?.type).toBe("done");
    expect(outcome.metrics.firstLegMs).not.toBeNull();
    expect(outcome.metrics.costUsd).toBeCloseTo(0.008);
  });

  it("délai dépassé : le match échoue (remboursé), les autres sont livrés", async () => {
    const f = fakeDeps({
      generate: async (l) => {
        if (l.fixtureId === 2) await new Promise((r) => setTimeout(r, 2_000));
        return output(70);
      },
    });
    const { outcome, events } = await run([leg(1), leg(2), leg(3)], f.deps);
    expect(f.failed).toEqual([{ legId: "leg-2", code: "TIMEOUT", status: "failed" }]);
    expect(f.completed.sort()).toEqual(["leg-1", "leg-3"]);
    expect(outcome.status).toBe("partial");
    const failedEvent = events.find((e) => e.type === "leg_failed");
    expect(failedEvent).toMatchObject({ refunded: 6 });
    expect(outcome.summary).toMatchObject({ legs: 2 });
  });

  it("une seule nouvelle tentative, seulement pour une erreur passagère", async () => {
    let calls = 0;
    const f = fakeDeps({
      generate: async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error("Too many requests"), { status: 429 });
        return output(70);
      },
    });
    await run([leg(1)], f.deps);
    expect(calls).toBe(2);
    expect(f.completed).toEqual(["leg-1"]);

    let calls2 = 0;
    const g = fakeDeps({
      generate: async () => {
        calls2 += 1;
        throw Object.assign(new Error("server"), { status: 503 });
      },
    });
    await run([leg(1)], g.deps);
    expect(calls2).toBe(2);
    expect(g.failed[0]).toMatchObject({ code: "AI_UNAVAILABLE" });

    let calls3 = 0;
    const h = fakeDeps({
      generate: async () => {
        calls3 += 1;
        throw new ComboLegError("INVALID_AI", "invalide", false);
      },
    });
    await run([leg(1)], h.deps);
    expect(calls3).toBe(1);
  });

  it("cache : une analyse identique est servie sans nouvel appel ; déduplication des demandes simultanées", async () => {
    let calls = 0;
    const f = fakeDeps({
      generate: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 100));
        return output(70);
      },
    });
    // Deux versions simultanées sur le même match (même empreinte).
    const [a, b] = await Promise.all([run([leg(7)], f.deps), run([{ ...leg(7), legId: "other" }], f.deps)]);
    expect(calls).toBe(1);
    const hits = [a, b].map((r) => r.events.find((e) => e.type === "leg_done")).filter((e) => e && "cacheHit" in e && e.cacheHit);
    expect(hits).toHaveLength(1);
    await run([{ ...leg(7), legId: "third" }], f.deps);
    expect(calls).toBe(1);
  });

  it("match commencé pendant l'analyse : exclu, pas d'échec facturé", async () => {
    const f = fakeDeps({
      completeLeg: async () => ({ ok: false, code: "EXCLUDED", reason: "STARTED", refunded: 6 }),
    });
    const { events, outcome } = await run([leg(1)], f.deps);
    expect(events.find((e) => e.type === "leg_excluded")).toMatchObject({ reason: "STARTED" });
    expect(outcome.summary).toBeNull();
  });

  it("direct : événement pendant l'analyse → données relues et nouvel essai", async () => {
    let saves = 0;
    let loads = 0;
    const f = fakeDeps({
      loadLeg: async (l) => {
        loads += 1;
        return { fingerprint: `lv-${loads}`, teams, label: "x", competitionId: l.fixtureId, kickoffAt: "2026-12-10T19:00:00Z", eventVersion: loads, snapshot: {}, payload: null };
      },
      completeLeg: async (legId) => {
        saves += 1;
        return saves === 1 ? { ok: false, code: "LIVE_CHANGED" } : { ok: true, leg: { id: legId } as never };
      },
    });
    await run([leg(1, "live")], f.deps);
    expect(loads).toBe(2);
    expect(f.completed).toEqual([]); // completed n'est pas suivi par ce faux ; on vérifie l'absence d'échec
    expect(f.failed).toEqual([]);
  });

  it("texte global de l'IA rejeté s'il invente un chiffre (gabarit utilisé)", async () => {
    const f = fakeDeps({
      writeSummaryText: async () => ({ text: "Ce combiné passe à 99 % selon nos calculs, aucun doute.", tokensIn: 10, tokensOut: 10, costUsd: 0 }),
    });
    const { outcome } = await run([leg(1), leg(2)], f.deps);
    expect(outcome.summary).toMatchObject({ generated_by: "template" });
    expect(String(outcome.summary?.text)).toContain("Aucun gain n'est garanti");
  });

  it("classement des erreurs passagères", () => {
    expect(isRetryable(new TimeoutError(10))).toBe(true);
    expect(isRetryable({ status: 429 })).toBe(true);
    expect(isRetryable({ status: 400 })).toBe(false);
    expect(isRetryable(new Error("fetch failed"))).toBe(true);
    expect(isRetryable(new Error("Zod"))).toBe(false);
  });
});
