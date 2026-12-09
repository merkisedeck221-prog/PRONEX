import { z } from "zod";
import type { MatchSummary } from "@/lib/ai/context/summarize";
import {
  buildComboRetryMessageV1,
  buildComboUserMessageV1,
  COMBO_SYSTEM_PROMPT_V1,
  comboLegJsonSchema,
} from "@/lib/ai/prompts/combo-v1";
import {
  allowedPrematchMarkets,
  isValidPrematchSelection,
  PREMATCH_COMBO_MARKETS,
  prematchSelectionLabel,
  type PrematchComboMarket,
} from "../markets";
import { CONFIDENCE_CAP_WITH_GAPS, CONFIDENCE_MAX, CONFIDENCE_MIN, type ComboRisk } from "../summary";
import { ComboLegError, type LegAlternative, type LegOutput } from "../types";

/**
 * Pronostic avant-match d'un match de combiné : dossier existant (match_contexts.summary,
 * le plus récent) → OpenAI (sortie structurée stricte, prompt combo-v1) → validation par le
 * code. Une réponse invalide est renvoyée UNE fois à l'IA avec les erreurs constatées.
 */

export interface AiRequest {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  timeoutMs: number;
  /** Messages précédents (nouvel essai après une réponse invalide). */
  history?: { role: "assistant" | "user"; content: string }[];
}

export interface AiResponse {
  content: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export type AiCall = (request: AiRequest) => Promise<AiResponse>;

export interface PrematchLegInput {
  summary: MatchSummary;
  teams: { home: string; away: string };
  categories: readonly string[];
  forcedMarket: string | null;
}

const FORBIDDEN = /garanti|certain|certitude|s[uû]r à 100|sans risque|imperdable|gagnant assuré/i;
const MIN_RETRY_MS = 4_000;

const rawSchema = z.object({
  market: z.string(),
  selection: z.string(),
  probability: z.number(),
  confidence: z.number(),
  risk: z.enum(["low", "medium", "high"]),
  reasoning: z.string(),
  alternative: z.object({ market: z.string(), selection: z.string(), probability: z.number() }).nullable(),
  data_gaps: z.array(z.string()).max(10),
});

const AVAILABILITY_LABELS: Record<string, string> = {
  form: "forme récente",
  standings: "classement",
  head_to_head: "confrontations directes",
  goal_averages: "moyennes de buts",
  corners_cards: "corners et cartons",
  injuries: "absences",
  provider_prediction: "estimation du fournisseur",
};

/** Données manquantes constatées dans le dossier (indépendamment de ce que dit l'IA). */
export function dossierGaps(summary: MatchSummary): string[] {
  const gaps: string[] = [];
  const availability = summary.data_quality.availability;
  if (availability) {
    for (const [key, value] of Object.entries(availability)) {
      if (value === "unavailable" && AVAILABILITY_LABELS[key]) gaps.push(AVAILABILITY_LABELS[key]);
    }
  } else if (!summary.data_quality.has_standings) {
    gaps.push("classement");
  }
  if (summary.data_quality.insufficient_data) gaps.push("historique insuffisant");
  return gaps;
}

const clampInt = (n: number, min: number, max: number) => Math.min(Math.max(Math.round(n), min), max);

export type ValidationResult = { ok: true; output: Omit<LegOutput, "tokensIn" | "tokensOut" | "costUsd"> } | { ok: false; errors: string[] };

/** Validation stricte d'une réponse de l'IA (marchés autorisés, sélections, bornes, ton). */
export function validatePrematchAnswer(raw: unknown, input: PrematchLegInput): ValidationResult {
  const parsed = rawSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: ["format de réponse invalide"] };
  const a = parsed.data;
  const allowed = allowedPrematchMarkets(input.categories, input.forcedMarket);
  const errors: string[] = [];
  if (!(allowed as string[]).includes(a.market)) errors.push(`marché « ${a.market} » non autorisé`);
  else if (!isValidPrematchSelection(a.market, a.selection)) errors.push(`sélection « ${a.selection} » invalide pour ${a.market}`);
  if (!Number.isFinite(a.probability) || a.probability < 1 || a.probability > 99) errors.push("probability doit être comprise entre 1 et 99");
  const reasoning = a.reasoning.replace(/\s+/g, " ").trim();
  if (reasoning.length < 20 || reasoning.length > 1200) errors.push("reasoning : 2 ou 3 phrases attendues");
  if (FORBIDDEN.test(reasoning)) errors.push("reasoning : aucune promesse de gain");
  if (errors.length) return { ok: false, errors };

  const market = a.market as PrematchComboMarket;
  const probability = clampInt(a.probability, 1, 99);
  const gaps = [...new Set([...dossierGaps(input.summary), ...a.data_gaps.map((g) => g.trim().slice(0, 60)).filter(Boolean)])].slice(0, 6);
  let confidence = clampInt(a.confidence, CONFIDENCE_MIN, CONFIDENCE_MAX);
  if (gaps.length > 0) confidence = Math.min(confidence, CONFIDENCE_CAP_WITH_GAPS);
  // Le risque ne peut pas être « faible » sous 65 % ni si des données manquent.
  let risk: ComboRisk = a.risk;
  if (risk === "low" && (probability < 65 || gaps.length > 0)) risk = "medium";
  if (probability < 40) risk = "high";

  let alternative: LegAlternative | null = null;
  const alt = a.alternative;
  if (
    alt &&
    (allowed as string[]).includes(alt.market) &&
    isValidPrematchSelection(alt.market, alt.selection) &&
    !(alt.market === a.market && alt.selection === a.selection) &&
    alt.probability > probability &&
    alt.probability <= 99
  ) {
    alternative = {
      market: alt.market,
      selection: alt.selection,
      selectionLabel: prematchSelectionLabel(alt.market as PrematchComboMarket, alt.selection, input.teams),
      probability: clampInt(alt.probability, 1, 99),
    };
  }

  return {
    ok: true,
    output: {
      market,
      selection: a.selection,
      selectionLabel: prematchSelectionLabel(market, a.selection, input.teams),
      probability,
      confidence,
      risk,
      reasoning,
      alternative,
      dataGaps: gaps,
    },
  };
}

export async function generatePrematchLeg(input: PrematchLegInput, ai: AiCall, timeoutMs: number): Promise<LegOutput> {
  const markets = allowedPrematchMarkets(input.categories, input.forcedMarket);
  if (markets.length === 0) throw new ComboLegError("NO_MARKET", "Aucun marché autorisé pour ce match.", false);
  const started = Date.now();
  const user = buildComboUserMessageV1({
    dossier: input.summary,
    markets: markets.map((code) => ({ code, selections: PREMATCH_COMBO_MARKETS[code].selections })),
  });
  const history: { role: "assistant" | "user"; content: string }[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd: number | null = null;
  let errors: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const remaining = timeoutMs - (Date.now() - started);
    if (attempt > 1 && remaining < MIN_RETRY_MS) break;
    const response = await ai({
      system: COMBO_SYSTEM_PROMPT_V1,
      user,
      schemaName: "combo_leg",
      schema: comboLegJsonSchema(),
      timeoutMs: remaining,
      history: [...history],
    });
    tokensIn += response.inputTokens;
    tokensOut += response.outputTokens;
    if (response.costUsd !== null) costUsd = (costUsd ?? 0) + response.costUsd;
    let raw: unknown = null;
    try {
      raw = response.content ? JSON.parse(response.content) : null;
    } catch {
      raw = null;
    }
    const result = validatePrematchAnswer(raw, input);
    if (result.ok) return { ...result.output, tokensIn, tokensOut, costUsd };
    errors = result.errors;
    history.push({ role: "assistant", content: response.content ?? "" }, { role: "user", content: buildComboRetryMessageV1(errors) });
  }
  throw new ComboLegError("INVALID_AI", `Réponse de l'IA invalide : ${errors.join(" ; ") || "délai"}`, false);
}
