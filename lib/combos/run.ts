import { COMBO_PROMPT_VERSION } from "@/lib/ai/prompts/combo-v1";
import { comboCacheKey } from "./fingerprint";
import { checkSummaryText, summarizeCombo, templateSummaryText, type ComboSummary, type SummaryLeg } from "./summary";
import { ComboLegError, type ComboEvent, type LegOutput, type LoadedLeg, type RunLeg, type StoredLeg } from "./types";

/**
 * Orchestration d'une version de combiné (dépendances injectées, testée sans réseau) :
 *  - tous les matchs en parallèle (Promise.allSettled) : un match lent ne bloque pas les autres ;
 *  - délai par match (réglages) dans un budget global ; UNE nouvelle tentative au plus,
 *    seulement pour une erreur passagère (réseau, 429, 5xx, délai) ;
 *  - cache partagé puis déduplication : deux demandes identiques ne coûtent qu'un appel ;
 *  - chaque match est enregistré et envoyé dès qu'il est prêt ; un échec rend ses crédits ;
 *  - analyse globale calculée par le code sur les matchs réussis ; métriques journalisées.
 * Le débit a déjà eu lieu (start_combo_version) : ce module ne fait que produire ou rembourser.
 */

export interface RunSettings {
  legTimeoutPrematchMs: number;
  legTimeoutLiveMs: number;
  cacheTtlPrematchS: number;
  cacheTtlLiveS: number;
  /** Budget global de la version (la fonction serverless est coupée à 60 s). */
  budgetMs: number;
}

export type CacheClaim = { state: "hit"; output: unknown } | { state: "busy" } | { state: "claimed" };
export type CompleteResult = { ok: true; leg: StoredLeg } | { ok: false; code: string; reason?: string; refunded?: number };

export interface ComboRunDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  loadLeg(leg: RunLeg): Promise<LoadedLeg>;
  generate(leg: RunLeg, loaded: LoadedLeg, timeoutMs: number): Promise<LegOutput>;
  claimCache(key: string, fixtureId: number, pendingS: number): Promise<CacheClaim>;
  fillCache(key: string, output: LegOutput, ttlS: number): Promise<void>;
  releaseCache(key: string): Promise<void>;
  completeLeg(legId: string, output: LegOutput, loaded: LoadedLeg, metrics: LegMetrics): Promise<CompleteResult>;
  failLeg(legId: string, code: string, status: "failed" | "excluded", metrics: LegMetrics): Promise<number>;
  finishVersion(versionId: string, summary: Record<string, unknown> | null, metrics: VersionMetrics): Promise<{ status: string; creditsRefunded: number }>;
  writeSummaryText?(summary: ComboSummary, legs: SummaryLeg[], timeoutMs: number): Promise<{ text: string | null; tokensIn: number; tokensOut: number; costUsd: number | null }>;
}

export interface LegMetrics {
  latencyMs: number;
  cacheHit: boolean;
  retries: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

export interface VersionMetrics {
  latencyMs: number;
  firstLegMs: number | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  cacheHits: number;
}

export interface RunInput {
  versionId: string;
  legs: RunLeg[];
  settings: RunSettings;
  onEvent: (event: ComboEvent) => void;
}

export interface RunOutcome {
  status: string;
  creditsRefunded: number;
  metrics: VersionMetrics;
  summary: Record<string, unknown> | null;
}

const BUSY_POLL_MS = 700;
const MIN_ATTEMPT_MS: Record<RunLeg["mode"], number> = { prematch: 3_000, live: 1_500 };
const SUMMARY_TEXT_TIMEOUT_MS = 6_000;

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Délai dépassé (${ms} ms)`);
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), Math.max(ms, 0));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Erreur passagère qui mérite une nouvelle tentative (réseau, 429, 5xx, délai). */
export function isRetryable(error: unknown): boolean {
  if (error instanceof ComboLegError) return error.retryable;
  if (error instanceof TimeoutError) return true;
  const e = error as { status?: unknown; name?: unknown; code?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (typeof e.status === "number") return e.status === 429 || e.status >= 500;
  const text = `${String(e.name ?? "")} ${String(e.code ?? "")} ${String(e.message ?? "")}`;
  return /timeout|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|APIConnection|socket hang up/i.test(text);
}

function errorCode(error: unknown): string {
  if (error instanceof ComboLegError) return error.code;
  if (error instanceof TimeoutError) return "TIMEOUT";
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 429) return "AI_RATE_LIMITED";
  if (typeof status === "number" && status >= 500) return "AI_UNAVAILABLE";
  return "GENERATION_FAILED";
}

const FAILURE_MESSAGES: Record<string, string> = {
  TIMEOUT: "Analyse trop longue pour ce match : crédits rendus.",
  AI_RATE_LIMITED: "Service d'analyse saturé pour ce match : crédits rendus.",
  AI_UNAVAILABLE: "Service d'analyse indisponible pour ce match : crédits rendus.",
  LIVE_CHANGED: "Le match a évolué pendant l'analyse : crédits rendus, régénérez-le.",
};

function sameOutput(raw: unknown): raw is LegOutput {
  const o = raw as Partial<LegOutput> | null;
  return !!o && typeof o.market === "string" && typeof o.selection === "string" && typeof o.probability === "number"
    && typeof o.confidence === "number" && typeof o.reasoning === "string";
}

export async function runComboVersion(input: RunInput, deps: ComboRunDeps): Promise<RunOutcome> {
  const started = deps.now();
  const deadline = started + input.settings.budgetMs;
  let firstLegMs: number | null = null;
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd = 0;
  let cacheHits = 0;
  const done: { leg: RunLeg; loaded: LoadedLeg; output: LegOutput }[] = [];

  const emit = (event: ComboEvent) => {
    try {
      input.onEvent(event);
    } catch {
      // Le flux du navigateur peut être fermé : la génération continue et reste relisible.
    }
  };

  async function produce(leg: RunLeg): Promise<void> {
    const legStart = deps.now();
    const timeout = leg.mode === "live" ? input.settings.legTimeoutLiveMs : input.settings.legTimeoutPrematchMs;
    const ttl = leg.mode === "live" ? input.settings.cacheTtlLiveS : input.settings.cacheTtlPrematchS;
    const metrics: LegMetrics = { latencyMs: 0, cacheHit: false, retries: 0, tokensIn: 0, tokensOut: 0, costUsd: null };
    emit({ type: "leg_started", legId: leg.legId, fixtureId: leg.fixtureId });

    const fail = async (code: string, status: "failed" | "excluded", reason?: string) => {
      metrics.latencyMs = deps.now() - legStart;
      let refunded = 0;
      try {
        refunded = await deps.failLeg(leg.legId, code, status, metrics);
      } catch (error) {
        // Rattrapage : finish_combo_version rembourse tout match resté en attente.
        console.error("[combo] échec non enregistré :", (error as Error).message);
      }
      if (status === "excluded") emit({ type: "leg_excluded", legId: leg.legId, fixtureId: leg.fixtureId, reason: reason ?? code, refunded });
      else emit({ type: "leg_failed", legId: leg.legId, fixtureId: leg.fixtureId, refunded, message: FAILURE_MESSAGES[code] ?? "Analyse impossible pour ce match : crédits rendus." });
    };

    let attempts = 0;
    for (;;) {
      attempts += 1;
      metrics.retries = attempts - 1;
      const remaining = Math.min(timeout - (deps.now() - legStart), deadline - deps.now());
      if (remaining < Math.min(MIN_ATTEMPT_MS[leg.mode], timeout / 4) && attempts > 1) {
        await fail("TIMEOUT", "failed");
        return;
      }
      let key: string | null = null;
      let claimed = false;
      try {
        const loaded = await withTimeout(deps.loadLeg(leg), Math.max(remaining, 0));
        key = comboCacheKey({
          fixtureId: leg.fixtureId,
          mode: leg.mode,
          forcedMarket: leg.forcedMarket,
          aiLevel: leg.aiLevel,
          categories: leg.categories,
          fingerprint: loaded.fingerprint,
          promptVersion: COMBO_PROMPT_VERSION,
        });

        // 1. Cache partagé, puis déduplication d'une génération identique en cours.
        let output: LegOutput | null = null;
        const pendingS = Math.ceil(timeout / 1000) + 5;
        let claim = await deps.claimCache(key, leg.fixtureId, pendingS);
        const waitUntil = deps.now() + Math.min(remaining / 2, 10_000);
        const pollMs = Math.min(BUSY_POLL_MS, Math.max(50, remaining / 8));
        while (claim.state === "busy" && deps.now() + pollMs < waitUntil) {
          await deps.sleep(pollMs);
          claim = await deps.claimCache(key, leg.fixtureId, pendingS);
        }
        if (claim.state === "hit" && sameOutput(claim.output)) {
          output = { ...claim.output, tokensIn: 0, tokensOut: 0, costUsd: 0 };
          metrics.cacheHit = true;
        } else {
          claimed = claim.state === "claimed";
          const left = Math.min(timeout - (deps.now() - legStart), deadline - deps.now());
          output = await withTimeout(deps.generate(leg, loaded, left), Math.max(left, 0));
          if (claimed) {
            await deps.fillCache(key, output, ttl).catch(() => undefined);
            claimed = false;
          }
        }

        metrics.tokensIn += output.tokensIn;
        metrics.tokensOut += output.tokensOut;
        if (output.costUsd !== null) metrics.costUsd = (metrics.costUsd ?? 0) + output.costUsd;
        metrics.latencyMs = deps.now() - legStart;

        // 2. Enregistrement (refus si le match a commencé, s'est terminé ou a évolué).
        const saved = await deps.completeLeg(leg.legId, output, loaded, metrics);
        if (saved.ok) {
          tokensIn += metrics.tokensIn;
          tokensOut += metrics.tokensOut;
          costUsd += metrics.costUsd ?? 0;
          if (metrics.cacheHit) cacheHits += 1;
          if (firstLegMs === null) firstLegMs = deps.now() - started;
          done.push({ leg, loaded, output });
          emit({ type: "leg_done", legId: leg.legId, fixtureId: leg.fixtureId, cacheHit: metrics.cacheHit, latencyMs: metrics.latencyMs, leg: saved.leg });
          return;
        }
        if (saved.code === "EXCLUDED") {
          emit({ type: "leg_excluded", legId: leg.legId, fixtureId: leg.fixtureId, reason: saved.reason ?? "LOCKED", refunded: saved.refunded ?? 0 });
          return;
        }
        if (saved.code === "LIVE_CHANGED" && attempts < 2) continue; // données du direct relues
        await fail(saved.code === "LIVE_CHANGED" ? "LIVE_CHANGED" : "SAVE_FAILED", "failed");
        return;
      } catch (error) {
        if (key && claimed) await deps.releaseCache(key).catch(() => undefined);
        if (attempts < 2 && isRetryable(error)) continue;
        console.error(`[combo] match ${leg.fixtureId} : ${(error as Error).message}`);
        await fail(errorCode(error), "failed");
        return;
      }
    }
  }

  await Promise.allSettled(input.legs.map((leg) => produce(leg)));

  // Analyse globale : calculée par le code ; texte de l'IA accepté seulement s'il est vérifié.
  let summary: Record<string, unknown> | null = null;
  const summaryLegs: SummaryLeg[] = done
    .sort((a, b) => a.leg.position - b.leg.position)
    .map(({ leg, loaded, output }) => ({
      fixtureId: leg.fixtureId,
      label: loaded.label,
      competitionId: loaded.competitionId,
      kickoffAt: loaded.kickoffAt,
      market: output.market,
      selection: output.selection,
      selectionLabel: output.selectionLabel,
      probability: output.probability,
      confidence: output.confidence,
      risk: output.risk,
      alternative: output.alternative,
      dataGaps: output.dataGaps,
    }));
  const computed = summarizeCombo(summaryLegs);
  if (computed) {
    let text = templateSummaryText(computed);
    let generatedBy = "template";
    const left = Math.min(SUMMARY_TEXT_TIMEOUT_MS, deadline - deps.now() - 1_000);
    if (deps.writeSummaryText && summaryLegs.length > 1 && left > 2_000) {
      try {
        const ai = await withTimeout(deps.writeSummaryText(computed, summaryLegs, left), left);
        tokensIn += ai.tokensIn;
        tokensOut += ai.tokensOut;
        costUsd += ai.costUsd ?? 0;
        const checked = checkSummaryText(ai.text, computed, summaryLegs);
        if (checked) {
          text = checked;
          generatedBy = "ai";
        }
      } catch (error) {
        console.error("[combo] texte global indisponible :", (error as Error).message);
      }
    }
    summary = { ...computed, text, generated_by: generatedBy };
  }

  const metrics: VersionMetrics = {
    latencyMs: deps.now() - started,
    firstLegMs,
    tokensIn,
    tokensOut,
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    cacheHits,
  };
  if (summary) emit({ type: "summary", summary });
  const finished = await deps.finishVersion(input.versionId, summary, metrics);
  console.info(
    JSON.stringify({
      event: "combo_version",
      version: input.versionId,
      legs: input.legs.length,
      succeeded: done.length,
      status: finished.status,
      latency_ms: metrics.latencyMs,
      first_leg_ms: metrics.firstLegMs,
      cache_hits: cacheHits,
      cost_usd: metrics.costUsd,
    }),
  );
  emit({ type: "done", status: finished.status, creditsRefunded: finished.creditsRefunded, latencyMs: metrics.latencyMs });
  return { status: finished.status, creditsRefunded: finished.creditsRefunded, metrics, summary };
}
