import { selectionLabel } from "@/lib/ai/labels";
import type { MarketCode } from "@/lib/ai/schema";
import { liveSelectionLabel, type LiveMarket } from "@/lib/live/markets";
import type { Category } from "@/lib/subscriptions/levels";

/**
 * Marchés d'un match de combiné.
 *  - Avant-match : mêmes codes et mêmes sélections que les pronostics partagés
 *    (résolus par public.settle_outcome_full), sauf le combiné d'un même match (COMBO).
 *    Catégories identiques à markets.category (migration 20261202090000_subscriptions.sql).
 *  - En direct : marchés du modèle live (résolus par public.live_line_outcome).
 */

export const PREMATCH_COMBO_MARKETS = {
  MATCH_RESULT: { category: "classic", selections: ["1", "N", "2"] },
  DOUBLE_CHANCE: { category: "classic", selections: ["1N", "12", "N2"] },
  OVER_UNDER_1_5: { category: "classic", selections: ["OVER", "UNDER"] },
  OVER_UNDER_2_5: { category: "classic", selections: ["OVER", "UNDER"] },
  OVER_UNDER_3_5: { category: "classic", selections: ["OVER", "UNDER"] },
  BTTS: { category: "classic", selections: ["YES", "NO"] },
  EXACT_SCORE: { category: "premium", selections: null },
  HT_RESULT: { category: "premium", selections: ["1", "N", "2"] },
  HT_FT: { category: "premium", selections: ["1/1", "1/N", "1/2", "N/1", "N/N", "N/2", "2/1", "2/N", "2/2"] },
  HANDICAP: { category: "premium", selections: ["HOME_-1.5", "AWAY_+1.5", "HOME_+1.5", "AWAY_-1.5"] },
  CORNERS_OVER_UNDER_9_5: { category: "premium", selections: ["OVER", "UNDER"] },
  CARDS_OVER_UNDER_4_5: { category: "premium", selections: ["OVER", "UNDER"] },
} as const satisfies Record<string, { category: Category; selections: readonly string[] | null }>;

export type PrematchComboMarket = keyof typeof PREMATCH_COMBO_MARKETS;
export const PREMATCH_COMBO_MARKET_CODES = Object.keys(PREMATCH_COMBO_MARKETS) as PrematchComboMarket[];

export function isPrematchComboMarket(code: string): code is PrematchComboMarket {
  return Object.hasOwn(PREMATCH_COMBO_MARKETS, code);
}

/** Marchés que l'IA peut choisir : catégories du lot qui a payé ; un marché imposé seul. */
export function allowedPrematchMarkets(categories: readonly string[], forced: string | null): PrematchComboMarket[] {
  if (forced && isPrematchComboMarket(forced)) return [forced];
  return PREMATCH_COMBO_MARKET_CODES.filter((m) => categories.includes(PREMATCH_COMBO_MARKETS[m].category));
}

const EXACT_SCORE_RE = /^(\d{1,2})-(\d{1,2})$/;

export function isValidPrematchSelection(market: string, selection: string): boolean {
  if (!isPrematchComboMarket(market)) return false;
  const allowed = PREMATCH_COMBO_MARKETS[market].selections;
  if (allowed === null) {
    const m = EXACT_SCORE_RE.exec(selection);
    return m !== null && Number(m[1]) <= 15 && Number(m[2]) <= 15;
  }
  return (allowed as readonly string[]).includes(selection);
}

export function prematchSelectionLabel(market: PrematchComboMarket, selection: string, teams: { home: string; away: string }): string {
  return selectionLabel(market as MarketCode, selection, teams);
}

/** Marché imposé (avant-match) → marché du modèle live, quand il existe. */
export function liveMarketFor(forced: string | null): LiveMarket | null {
  switch (forced) {
    case "MATCH_RESULT":
      return "RESULT";
    case "DOUBLE_CHANCE":
      return "DOUBLE_CHANCE";
    case "BTTS":
      return "BTTS";
    case "OVER_UNDER_1_5":
    case "OVER_UNDER_2_5":
    case "OVER_UNDER_3_5":
      return "TOTAL_GOALS";
    default:
      return null;
  }
}

export function liveLabel(market: LiveMarket, selection: string, teams: { home: string; away: string }): string {
  return liveSelectionLabel(market, selection, teams.home, teams.away);
}

/** Libellés français des marchés que l'utilisateur peut imposer (liste déroulante du combiné). */
export const PREMATCH_COMBO_MARKET_LABELS: Record<PrematchComboMarket, string> = {
  MATCH_RESULT: "Résultat du match (1N2)",
  DOUBLE_CHANCE: "Double chance",
  OVER_UNDER_1_5: "Plus / moins de 1,5 but",
  OVER_UNDER_2_5: "Plus / moins de 2,5 buts",
  OVER_UNDER_3_5: "Plus / moins de 3,5 buts",
  BTTS: "Les deux équipes marquent",
  EXACT_SCORE: "Score exact",
  HT_RESULT: "Résultat à la mi-temps",
  HT_FT: "Mi-temps / fin de match",
  HANDICAP: "Handicap",
  CORNERS_OVER_UNDER_9_5: "Corners : plus / moins de 9,5",
  CARDS_OVER_UNDER_4_5: "Cartons : plus / moins de 4,5",
};
