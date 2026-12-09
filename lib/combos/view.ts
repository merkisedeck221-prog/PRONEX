import { summarizeCombo, type ComboRisk, type ComboSummary, type SummaryLeg } from "./summary";

/**
 * Vue d'un combiné (pure, testée) : état de chaque match (avant-match / direct /
 * terminé / verrouillé, mêmes règles que private.combo_leg_mode), pronostic en cours
 * par match (le plus récent réussi, toutes versions confondues) et analyse globale
 * recalculée par le code sur ces pronostics après une régénération partielle.
 */

export type LegPhase = "prematch" | "live" | "finished" | "locked";

const LIVE_STATUSES = new Set(["1H", "HT", "2H"]);
const UPCOMING_STATUSES = new Set(["NS", "TBD"]);
const FINISHED_STATUSES = new Set(["FT", "AET", "PEN", "PST", "CANC", "ABD", "AWD", "WO"]);

export function legPhase(
  fixture: { statusShort: string; kickoffAt: string },
  live: { isLive: boolean; statusShort: string } | null,
  now: number = Date.now(),
): LegPhase {
  if (live?.isLive && LIVE_STATUSES.has(live.statusShort)) return "live";
  if (UPCOMING_STATUSES.has(fixture.statusShort) && Date.parse(fixture.kickoffAt) > now) return "prematch";
  if (FINISHED_STATUSES.has(fixture.statusShort)) return "finished";
  return "locked";
}

export interface VersionLegRow {
  id: string;
  version_id: string;
  fixture_id: number;
  mode: string;
  status: string;
  market: string | null;
  selection: string | null;
  selection_label: string | null;
  probability: number | null;
  confidence: number | null;
  risk: string | null;
  reasoning: string | null;
  alternative: unknown;
  credits_charged: number;
  refunded_at: string | null;
  result: string;
  error: string | null;
  created_at: string;
  data_snapshot?: unknown;
}

/** Pronostic affiché par match : le plus récent réussi ; sinon la dernière tentative (échec, exclusion). */
export function currentLegs<T extends Pick<VersionLegRow, "fixture_id" | "status" | "created_at">>(rows: readonly T[]): Map<number, T> {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const out = new Map<number, T>();
  for (const row of sorted) {
    const seen = out.get(row.fixture_id);
    if (!seen) out.set(row.fixture_id, row);
    else if (seen.status !== "succeeded" && row.status === "succeeded") out.set(row.fixture_id, row);
  }
  return out;
}

function alternativeOf(value: unknown): SummaryLeg["alternative"] {
  if (!value || typeof value !== "object") return null;
  const a = value as Record<string, unknown>;
  if (typeof a.market !== "string" || typeof a.selection !== "string" || typeof a.probability !== "number") return null;
  const label = typeof a.selection_label === "string" ? a.selection_label : typeof a.selectionLabel === "string" ? a.selectionLabel : a.selection;
  return { market: a.market, selection: a.selection, selectionLabel: label, probability: a.probability };
}

function gapsOf(snapshot: unknown): string[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const gaps = (snapshot as Record<string, unknown>).data_gaps;
  return Array.isArray(gaps) ? gaps.filter((g): g is string => typeof g === "string") : [];
}

const RISKS = new Set<ComboRisk>(["low", "medium", "high"]);

/** Analyse globale des pronostics en cours (matchs encore dans le combiné). */
export function currentSummary(
  fixtures: readonly { fixtureId: number; label: string; competitionId: number; kickoffAt: string }[],
  current: ReadonlyMap<number, VersionLegRow>,
): ComboSummary | null {
  const legs: SummaryLeg[] = [];
  for (const f of fixtures) {
    const row = current.get(f.fixtureId);
    if (!row || row.status !== "succeeded" || !row.market || !row.selection || row.probability === null) continue;
    legs.push({
      fixtureId: f.fixtureId,
      label: f.label,
      competitionId: f.competitionId,
      kickoffAt: f.kickoffAt,
      market: row.market,
      selection: row.selection,
      selectionLabel: row.selection_label ?? row.selection,
      probability: row.probability,
      confidence: row.confidence ?? 50,
      risk: RISKS.has(row.risk as ComboRisk) ? (row.risk as ComboRisk) : "medium",
      alternative: alternativeOf(row.alternative),
      dataGaps: gapsOf(row.data_snapshot),
    });
  }
  return legs.length >= 2 ? summarizeCombo(legs) : null;
}

export const RISK_LABELS: Record<ComboRisk, string> = { low: "faible", medium: "modéré", high: "élevé" };

export const VERSION_STATUS_LABELS: Record<string, string> = {
  running: "En cours",
  succeeded: "Terminée",
  partial: "Partielle",
  failed: "Échouée",
};
