/**
 * Types partagés (serveur et navigateur) du module Live.
 */

export type LiveEventView = {
  kind: "goal" | "own_goal" | "penalty_goal" | "red_card";
  minute: number;
  extraMinute: number | null;
  side: "home" | "away";
  player: string | null;
};

export type LiveTeamView = { name: string; logo: string | null };

export type LiveMatchView = {
  fixtureId: number;
  competition: string;
  home: LiveTeamView;
  away: LiveTeamView;
  status: string;
  elapsed: number | null;
  extra: number | null;
  goalsHome: number;
  goalsAway: number;
  isLive: boolean;
  eventVersion: number;
  updatedAt: string;
  events: LiveEventView[];
};

export type LiveFeed = { matches: LiveMatchView[]; serverTime: string };

/** Libellé de la minute : « 23' », « 45+2' », « MT », « Terminé ». */
export function minuteLabel(m: Pick<LiveMatchView, "status" | "elapsed" | "extra" | "isLive">): string {
  if (m.status === "HT") return "MT";
  if (!m.isLive || ["FT", "AET", "PEN"].includes(m.status)) return "Terminé";
  if (m.status === "BT") return "Pause";
  if (m.status === "P") return "Tirs au but";
  if (m.status === "SUSP" || m.status === "INT") return "Interrompu";
  if (m.elapsed === null) return "En cours";
  return m.extra ? `${m.elapsed}+${m.extra}'` : `${m.elapsed}'`;
}

export function eventMinuteLabel(e: Pick<LiveEventView, "minute" | "extraMinute">): string {
  return e.extraMinute ? `${e.minute}+${e.extraMinute}'` : `${e.minute}'`;
}

/** Statuts du temps réglementaire en cours (générateur ouvert). */
export function isGeneratable(m: Pick<LiveMatchView, "status" | "isLive">): boolean {
  return m.isLive && ["1H", "HT", "2H"].includes(m.status);
}
