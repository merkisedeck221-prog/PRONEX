/**
 * Marchés des coupons live (identiques à la contrainte SQL live_coupon_lines_selection_check).
 * Tous se résolvent au score du TEMPS RÉGLEMENTAIRE (ft_home / ft_away).
 */

export const LIVE_MARKETS = ["RESULT", "DOUBLE_CHANCE", "TOTAL_GOALS", "BTTS"] as const;
export type LiveMarket = (typeof LIVE_MARKETS)[number];

export const LIVE_MARKET_LABELS: Record<LiveMarket, string> = {
  RESULT: "Résultat final",
  DOUBLE_CHANCE: "Double chance",
  TOTAL_GOALS: "Nombre de buts",
  BTTS: "Les deux équipes marquent",
};

const TOTAL_RE = /^(OVER|UNDER)_(\d)\.5$/;

/** Sélection valide pour le marché (même règle que la base). */
export function isValidLiveSelection(market: LiveMarket, selection: string): boolean {
  switch (market) {
    case "RESULT":
      return ["1", "X", "2"].includes(selection);
    case "DOUBLE_CHANCE":
      return ["1X", "12", "X2"].includes(selection);
    case "BTTS":
      return selection === "YES" || selection === "NO";
    case "TOTAL_GOALS":
      return TOTAL_RE.test(selection);
  }
}

/** Ligne de buts d'une sélection « OVER_2.5 » → 2.5. */
export function totalLine(selection: string): number | null {
  const m = TOTAL_RE.exec(selection);
  return m ? Number(m[2]) + 0.5 : null;
}

/** Libellé français du pari conseillé. */
export function liveSelectionLabel(market: LiveMarket, selection: string, home: string, away: string): string {
  switch (market) {
    case "RESULT":
      return selection === "1" ? `Victoire ${home}` : selection === "2" ? `Victoire ${away}` : "Match nul";
    case "DOUBLE_CHANCE":
      return selection === "1X" ? `${home} ou nul` : selection === "X2" ? `Nul ou ${away}` : `${home} ou ${away}`;
    case "BTTS":
      return selection === "YES" ? "Les deux équipes marquent : oui" : "Les deux équipes marquent : non";
    case "TOTAL_GOALS": {
      const line = totalLine(selection);
      const n = line === null ? "?" : String(line).replace(".", ",");
      return selection.startsWith("OVER") ? `Plus de ${n} buts dans le match` : `Moins de ${n} buts dans le match`;
    }
  }
}
