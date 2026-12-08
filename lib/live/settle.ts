import { totalLine, type LiveMarket } from "./markets";

/**
 * Résolution d'une ligne de coupon live au score du temps réglementaire.
 * Règles IDENTIQUES à public.live_line_outcome (SQL) : toute modification se fait
 * dans les deux et dans tests/fixtures/live-settlement-cases.json (test croisé).
 */
export function liveLineOutcome(market: LiveMarket, selection: string, home: number, away: number): "won" | "lost" | null {
  switch (market) {
    case "RESULT":
      return (selection === "1" && home > away) || (selection === "X" && home === away) || (selection === "2" && home < away)
        ? "won"
        : "lost";
    case "DOUBLE_CHANCE":
      return (selection === "1X" && home >= away) || (selection === "12" && home !== away) || (selection === "X2" && home <= away)
        ? "won"
        : "lost";
    case "BTTS":
      return (selection === "YES") === (home > 0 && away > 0) ? "won" : "lost";
    case "TOTAL_GOALS": {
      const line = totalLine(selection);
      if (line === null) return null;
      const total = home + away;
      return (selection.startsWith("OVER") && total > line) || (selection.startsWith("UNDER") && total < line) ? "won" : "lost";
    }
  }
}
