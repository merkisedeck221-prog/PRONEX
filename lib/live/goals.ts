import type { LiveMatchView } from "./types";

/**
 * Détection des nouveaux buts entre deux lectures du direct (fonction PURE).
 * Seule une HAUSSE du score compte (un but annulé par la VAR ne déclenche rien).
 * Le buteur n'est cité que si l'API l'a fourni pour le dernier but de l'équipe.
 */
export type ScoreSnapshot = ReadonlyMap<number, { home: number; away: number }>;

export type GoalAlert = { fixtureId: number; side: "home" | "away"; team: string; scorer: string | null; score: string };

export function snapshotScores(matches: readonly LiveMatchView[]): Map<number, { home: number; away: number }> {
  return new Map(matches.map((m) => [m.fixtureId, { home: m.goalsHome, away: m.goalsAway }]));
}

export function detectGoals(previous: ScoreSnapshot, matches: readonly LiveMatchView[]): GoalAlert[] {
  const alerts: GoalAlert[] = [];
  for (const m of matches) {
    const before = previous.get(m.fixtureId);
    if (!before) continue; // match qui vient d'apparaître : pas d'alerte sur le score déjà acquis
    for (const side of ["home", "away"] as const) {
      const now = side === "home" ? m.goalsHome : m.goalsAway;
      const then = side === "home" ? before.home : before.away;
      if (now <= then) continue;
      const lastGoal = [...m.events].reverse().find((e) => e.side === side && e.kind !== "red_card");
      alerts.push({
        fixtureId: m.fixtureId,
        side,
        team: side === "home" ? m.home.name : m.away.name,
        scorer: lastGoal?.player ?? null,
        score: `${m.home.name} ${m.goalsHome}-${m.goalsAway} ${m.away.name}`,
      });
    }
  }
  return alerts;
}
