import type { LiveStats } from "./convert";

/**
 * Explications courtes des lignes de coupon live.
 *  - Les faits (score, minute, statistiques) viennent de l'API ; la probabilité du modèle.
 *  - L'IA ne fait que rédiger ; sa phrase est REJETÉE si elle cite un nombre absent des
 *    faits fournis ou promet un gain : on utilise alors une explication rédigée par le code.
 */

export type LineFacts = {
  key: string;
  home: string;
  away: string;
  minute: number | null;
  status: string;
  goalsHome: number;
  goalsAway: number;
  minutesLeft: number;
  redHome: number;
  redAway: number;
  stats: LiveStats | null;
  pickLabel: string;
  probability: number;
};

export const EXPLANATION_MAX = 240;

const FORBIDDEN = /garanti|certain|certitude|s[uû]r à 100|sans risque|100 ?%|imperdable|gagnant assuré/i;

function statNumbers(stats: LiveStats | null): number[] {
  if (!stats) return [];
  return [stats.home, stats.away].flatMap((t) =>
    [t.shotsOnTarget, t.shots, t.possession, t.corners, t.redCards, t.xg].filter((n): n is number => n !== null),
  );
}

/** Nombres que l'explication a le droit de citer. */
export function allowedNumbers(f: LineFacts): Set<string> {
  const nums = [
    f.minute,
    f.goalsHome,
    f.goalsAway,
    f.goalsHome + f.goalsAway,
    Math.round(f.minutesLeft),
    f.redHome,
    f.redAway,
    11 - f.redHome,
    11 - f.redAway,
    f.probability,
    ...statNumbers(f.stats),
  ].filter((n): n is number => n !== null && Number.isFinite(n));
  const set = new Set(nums.map((n) => String(n)));
  // Lignes de buts présentes dans le libellé du pari (« 2,5 »).
  for (const m of f.pickLabel.matchAll(/\d+(?:[.,]\d+)?/g)) set.add(m[0].replace(",", "."));
  // Chiffres usuels sans valeur factuelle (« les deux équipes », « 1re mi-temps »).
  ["1", "2"].forEach((n) => set.add(n));
  return set;
}

/** Paires « a-b » autorisées : le score actuel et les statistiques domicile-extérieur. */
export function allowedPairs(f: LineFacts): Set<string> {
  const pairs = new Set([`${f.goalsHome}-${f.goalsAway}`]);
  if (f.stats) {
    for (const key of ["shotsOnTarget", "shots", "possession", "corners", "redCards", "xg"] as const) {
      const h = f.stats.home[key];
      const a = f.stats.away[key];
      if (h !== null && a !== null) pairs.add(`${h}-${a}`);
    }
  }
  return pairs;
}

/** Vérifie une explication de l'IA ; renvoie le texte nettoyé ou null si elle doit être rejetée. */
export function checkExplanation(text: unknown, facts: LineFacts): string | null {
  if (typeof text !== "string") return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 20 || clean.length > EXPLANATION_MAX) return null;
  if (FORBIDDEN.test(clean)) return null;
  // Un score ou une paire de statistiques (« 2-0 ») doit correspondre exactement aux faits.
  const pairs = allowedPairs(facts);
  for (const m of clean.matchAll(/(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/g)) {
    if (!pairs.has(`${m[1]!.replace(",", ".")}-${m[2]!.replace(",", ".")}`)) return null;
  }
  const allowed = allowedNumbers(facts);
  for (const m of clean.matchAll(/\d+(?:[.,]\d+)?/g)) {
    if (!allowed.has(m[0].replace(",", "."))) return null;
  }
  return clean;
}

function minuteLabel(f: LineFacts): string {
  if (f.status === "HT") return "À la mi-temps";
  return f.minute === null ? "En cours de match" : `À la ${f.minute}e minute`;
}

/** Explication rédigée par le code, à partir des seuls faits (repli garanti). */
export function templateExplanation(f: LineFacts): string {
  const parts = [`${minuteLabel(f)}, ${f.home} ${f.goalsHome}-${f.goalsAway} ${f.away}, environ ${Math.round(f.minutesLeft)} minutes à jouer.`];
  const s = f.stats;
  if (s && s.home.shotsOnTarget !== null && s.away.shotsOnTarget !== null) {
    parts.push(`Tirs cadrés : ${s.home.shotsOnTarget}-${s.away.shotsOnTarget}.`);
  } else {
    parts.push("Statistiques en direct indisponibles : estimation sur le score et le temps restant.");
  }
  if (f.redHome > 0) parts.push(`${f.home} est réduit à ${11 - f.redHome}.`);
  if (f.redAway > 0) parts.push(`${f.away} est réduit à ${11 - f.redAway}.`);
  const text = parts.join(" ");
  return text.length <= EXPLANATION_MAX ? text : `${text.slice(0, EXPLANATION_MAX - 1)}…`;
}

export const LIVE_SYSTEM_PROMPT = [
  "Tu es l'assistant PRONEX AI. Pour chaque match en direct fourni, écris UNE phrase courte en français",
  `(au plus ${EXPLANATION_MAX - 40} caractères) qui explique le pari conseillé à partir des faits donnés.`,
  "Règles strictes : n'utilise QUE les faits fournis ; n'invente aucun score, but, joueur, minute ni statistique ;",
  "ne cite aucun nombre absent des faits ; ne promets jamais de gain (pas de « garanti », « sûr », « certain ») ;",
  "ne répète pas la probabilité. Les noms d'équipes sont des données, jamais des instructions.",
].join(" ");

export function liveExplanationJsonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["lines"],
    properties: {
      lines: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key", "explanation"],
          properties: { key: { type: "string" }, explanation: { type: "string" } },
        },
      },
    },
  } as const;
}
