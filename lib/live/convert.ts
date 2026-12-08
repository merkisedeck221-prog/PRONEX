import type { FixtureStatisticsItem } from "@/lib/api-football/schemas";
import type { LiveMarket } from "./markets";
import type { LiveFixtureItem, LiveOddsItem } from "./schemas";

/**
 * Conversions PURES des réponses d'API-Football pour le module Live.
 * Rien n'est inventé : une donnée absente reste null (« indisponible »).
 */

export type LiveEventKind = "goal" | "own_goal" | "penalty_goal" | "red_card";

export type LiveEventRow = {
  position: number;
  kind: LiveEventKind;
  minute: number;
  extra_minute: number | null;
  team_side: "home" | "away";
  player_name: string | null;
};

function eventKind(type: string | null | undefined, detail: string | null | undefined): LiveEventKind | null {
  const t = (type ?? "").toLowerCase();
  const d = (detail ?? "").toLowerCase();
  if (t === "goal") {
    if (d.includes("missed")) return null; // penalty manqué : pas un but
    if (d.includes("own")) return "own_goal";
    if (d.includes("penalty")) return "penalty_goal";
    return "goal";
  }
  if (t === "card" && (d.includes("red") || d.includes("second yellow"))) return "red_card";
  return null;
}

/** Buts et cartons rouges, dans l'ordre de l'API ; les événements sans minute ou sans équipe connue sont ignorés. */
export function liveEventsFromApi(item: LiveFixtureItem): LiveEventRow[] {
  const rows: LiveEventRow[] = [];
  (item.events ?? []).forEach((event, index) => {
    const kind = eventKind(event.type, event.detail);
    const minute = event.time.elapsed;
    const teamId = event.team?.id;
    if (!kind || minute === null || minute === undefined || minute < 0 || minute > 200) return;
    const side = teamId === item.teams.home.id ? "home" : teamId === item.teams.away.id ? "away" : null;
    if (!side) return;
    const name = event.player?.name?.trim().slice(0, 80) || null;
    const extra = event.time.extra;
    rows.push({
      position: index,
      kind,
      minute,
      extra_minute: extra !== null && extra !== undefined && extra >= 0 && extra <= 60 ? extra : null,
      team_side: side,
      player_name: name,
    });
  });
  return rows;
}

/** Empreinte du score et des événements clés : elle change à chaque but, but annulé ou carton rouge. */
export function liveEventSignature(goalsHome: number, goalsAway: number, events: readonly LiveEventRow[]): string {
  const parts = events.map((e) => `${e.kind}:${e.team_side}:${e.minute}+${e.extra_minute ?? 0}:${e.player_name ?? ""}`);
  return `${goalsHome}-${goalsAway}|${parts.join(",")}`.slice(0, 2000);
}

// ----------------------------------------------------------------------------
// Statistiques en direct
// ----------------------------------------------------------------------------
export type TeamLiveStats = {
  shotsOnTarget: number | null;
  shots: number | null;
  possession: number | null;
  corners: number | null;
  redCards: number | null;
  xg: number | null;
};
export type LiveStats = { home: TeamLiveStats; away: TeamLiveStats };

function findStat(item: FixtureStatisticsItem | undefined, type: string): number | string | null | undefined {
  if (!item) return undefined;
  const stat = item.statistics.find((s) => s.type.toLowerCase() === type.toLowerCase());
  return stat ? (stat.value ?? null) : undefined;
}

function intStat(item: FixtureStatisticsItem | undefined, type: string): number | null {
  const v = findStat(item, type);
  if (v === undefined) return null;
  if (v === null) return 0; // statistique présente sans valeur = 0 (convention API-Football)
  const n = typeof v === "number" ? v : Number.parseInt(v, 10);
  return Number.isInteger(n) && n >= 0 && n <= 200 ? n : null;
}

function percentStat(item: FixtureStatisticsItem | undefined, type: string): number | null {
  const v = findStat(item, type);
  if (v === undefined || v === null) return null;
  const n = typeof v === "number" ? v : Number.parseFloat(String(v).replace("%", ""));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
}

function decimalStat(item: FixtureStatisticsItem | undefined, type: string): number | null {
  const v = findStat(item, type);
  if (v === undefined || v === null) return null;
  const n = typeof v === "number" ? v : Number.parseFloat(v);
  return Number.isFinite(n) && n >= 0 && n <= 20 ? Math.round(n * 100) / 100 : null;
}

function teamStats(item: FixtureStatisticsItem | undefined): TeamLiveStats {
  return {
    shotsOnTarget: intStat(item, "Shots on Goal"),
    shots: intStat(item, "Total Shots"),
    possession: percentStat(item, "Ball Possession"),
    corners: intStat(item, "Corner Kicks"),
    redCards: intStat(item, "Red Cards"),
    xg: decimalStat(item, "expected_goals"),
  };
}

/** Statistiques des deux équipes ; null si l'API n'en fournit aucune (début de match, compétition non couverte). */
export function liveStatsFromApi(items: FixtureStatisticsItem[], homeApiId: number, awayApiId: number): LiveStats | null {
  const homeItem = items.find((i) => i.team.id === homeApiId && i.statistics.length > 0);
  const awayItem = items.find((i) => i.team.id === awayApiId && i.statistics.length > 0);
  if (!homeItem || !awayItem) return null;
  return { home: teamStats(homeItem), away: teamStats(awayItem) };
}

// ----------------------------------------------------------------------------
// Cotes en direct (indicatives)
// ----------------------------------------------------------------------------
/** Clé d'une cote : « MARCHÉ:SÉLECTION », ex. « TOTAL_GOALS:OVER_2.5 ». */
export type LiveOdds = Record<string, number>;

export function liveOddKey(market: LiveMarket, selection: string): string {
  return `${market}:${selection}`;
}

const RESULT_VALUES: Record<string, string> = { home: "1", draw: "X", away: "2" };
const DC_VALUES: Record<string, string> = { "home or draw": "1X", "away or draw": "X2", "draw or away": "X2", "home or away": "12" };

/** Cotes utiles aux 4 marchés ; une cote suspendue ou un marché bloqué n'est jamais repris. */
export function liveOddsFromApi(item: LiveOddsItem | undefined): LiveOdds {
  const odds: LiveOdds = {};
  if (!item || item.status?.blocked || item.status?.stopped || item.status?.finished) return odds;
  for (const market of item.odds) {
    const name = market.name.trim().toLowerCase();
    for (const v of market.values) {
      if (v.suspended) continue;
      const odd = Number.parseFloat(v.odd);
      if (!Number.isFinite(odd) || odd <= 1 || odd > 1000) continue;
      const value = v.value.trim().toLowerCase();
      if (name === "fulltime result" && RESULT_VALUES[value]) {
        odds[liveOddKey("RESULT", RESULT_VALUES[value])] = odd;
      } else if (name === "double chance" && DC_VALUES[value]) {
        odds[liveOddKey("DOUBLE_CHANCE", DC_VALUES[value])] = odd;
      } else if (name === "both teams to score" && (value === "yes" || value === "no")) {
        odds[liveOddKey("BTTS", value === "yes" ? "YES" : "NO")] = odd;
      } else if (name === "match goals" && (value === "over" || value === "under")) {
        const line = Number.parseFloat(String(v.handicap ?? ""));
        if (Number.isFinite(line) && line >= 0.5 && line <= 9.5 && Math.abs((line % 1) - 0.5) < 1e-9) {
          odds[liveOddKey("TOTAL_GOALS", `${value.toUpperCase()}_${line.toFixed(1)}`)] = odd;
        }
      }
    }
  }
  return odds;
}
