import { liveOddKey, type LiveOdds, type LiveStats } from "./convert";
import type { LiveMarket } from "./markets";

/**
 * Modèle statistique du générateur live (fonction PURE, déterministe).
 *
 * Buts restants de chaque équipe ~ loi de Poisson dont l'intensité dépend :
 *  - du temps restant dans le TEMPS RÉGLEMENTAIRE (temps additionnel estimé) ;
 *  - d'un rythme de base (moyennes européennes : 1,45 but à domicile, 1,15 à l'extérieur par match) ;
 *  - des statistiques en direct quand l'API les fournit (tirs cadrés, xG), avec un
 *    rétrécissement vers le rythme de base pour ne pas sur-réagir en début de match ;
 *  - des cartons rouges (équipe réduite moins dangereuse, adversaire plus dangereux).
 * La probabilité affichée vient de ce calcul, jamais de l'IA.
 */

export const BASE_HOME_GOALS_PER_90 = 1.45;
export const BASE_AWAY_GOALS_PER_90 = 1.15;
/** Tirs cadrés par match (deux équipes), ordre de grandeur des grands championnats. */
const BASE_SHOTS_ON_TARGET_PER_90 = 8.5;

/** Statuts pour lesquels un coupon peut être généré (temps réglementaire en cours). */
export const GENERATABLE_STATUSES = ["1H", "HT", "2H"] as const;

export type LiveState = {
  status: string;
  elapsed: number | null;
  extra: number | null;
  goalsHome: number;
  goalsAway: number;
  redHome: number;
  redAway: number;
  stats: LiveStats | null;
  odds: LiveOdds;
};

export type Candidate = { market: LiveMarket; selection: string; probability: number; odd: number | null };

export type ModelResult = {
  minutesLeft: number;
  lambdaHome: number;
  lambdaAway: number;
  candidates: Candidate[];
  pick: Candidate;
};

function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/** Minutes restantes du temps réglementaire, temps additionnel compris (estimation). */
export function minutesLeft(status: string, elapsed: number | null, extra: number | null): number {
  const e = elapsed ?? 0;
  if (status === "1H") return Math.max(45 - Math.min(e, 45), 0) + (e >= 45 ? Math.max(0.5, 2 - (extra ?? 0)) : 2) + 45 + 4;
  if (status === "HT") return 45 + 4;
  if (status === "2H") return e >= 90 ? Math.max(0.5, 4 - (extra ?? 0)) : 90 - e + 4;
  return 0;
}

function poisson(lambda: number, max: number): number[] {
  const p: number[] = [];
  let term = Math.exp(-lambda);
  for (let k = 0; k <= max; k += 1) {
    p.push(term);
    term = (term * lambda) / (k + 1);
  }
  return p;
}

/** Intensités des buts restants pour chaque équipe. */
export function remainingIntensity(state: LiveState): { home: number; away: number; minutesLeft: number } {
  const left = minutesLeft(state.status, state.elapsed, state.extra);
  const played = clamp(state.elapsed ?? 0, 0, 95);
  let home = BASE_HOME_GOALS_PER_90;
  let away = BASE_AWAY_GOALS_PER_90;

  const s = state.stats;
  if (s && played >= 10) {
    // Poids des statistiques : croît avec le temps joué (0 à 10 min, ~0,6 à la 90e).
    const w = clamp(played / 150, 0, 0.6);
    const xgH = s.home.xg;
    const xgA = s.away.xg;
    if (xgH !== null && xgA !== null) {
      home = (1 - w) * home + w * (xgH / played) * 90;
      away = (1 - w) * away + w * (xgA / played) * 90;
    } else if (s.home.shotsOnTarget !== null && s.away.shotsOnTarget !== null) {
      const sotH = s.home.shotsOnTarget;
      const sotA = s.away.shotsOnTarget;
      const tempo = (((sotH + sotA) / played) * 90) / BASE_SHOTS_ON_TARGET_PER_90;
      const share = (sotH + 1) / (sotH + sotA + 2); // part des tirs cadrés, lissée
      const total = BASE_HOME_GOALS_PER_90 + BASE_AWAY_GOALS_PER_90;
      const tempoAdj = clamp(1 + w * (tempo - 1), 0.6, 1.6);
      const shareAdj = (1 - w) * (BASE_HOME_GOALS_PER_90 / total) + w * share;
      home = total * tempoAdj * shareAdj;
      away = total * tempoAdj * (1 - shareAdj);
    }
  }

  // Cartons rouges : -25 % pour l'équipe réduite, +15 % pour l'adversaire, par carton.
  home *= 0.75 ** state.redHome * 1.15 ** state.redAway;
  away *= 0.75 ** state.redAway * 1.15 ** state.redHome;

  const factor = left / 90;
  return { home: clamp(home, 0.1, 5) * factor, away: clamp(away, 0.1, 5) * factor, minutesLeft: left };
}

const MAX_GOALS = 12;

/** Probabilités des issues finales (temps réglementaire) et choix du pari conseillé. */
export function runLiveModel(state: LiveState): ModelResult {
  const { home: lh, away: la, minutesLeft: left } = remainingIntensity(state);
  const ph = poisson(lh, MAX_GOALS);
  const pa = poisson(la, MAX_GOALS);
  let pHome = 0;
  let pDraw = 0;
  let pAway = 0;
  let pBtts = 0;
  const totalDist = new Array<number>(2 * MAX_GOALS + 1).fill(0);
  for (let i = 0; i <= MAX_GOALS; i += 1) {
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      const p = ph[i]! * pa[j]!;
      const fh = state.goalsHome + i;
      const fa = state.goalsAway + j;
      if (fh > fa) pHome += p;
      else if (fh === fa) pDraw += p;
      else pAway += p;
      if (fh > 0 && fa > 0) pBtts += p;
      totalDist[i + j]! += p;
    }
  }
  const mass = pHome + pDraw + pAway; // ≈ 1 (troncature)

  const candidates: Candidate[] = [];
  const add = (market: LiveMarket, selection: string, p: number) => {
    candidates.push({ market, selection, probability: p / mass, odd: state.odds[liveOddKey(market, selection)] ?? null });
  };
  add("RESULT", "1", pHome);
  add("RESULT", "X", pDraw);
  add("RESULT", "2", pAway);
  add("DOUBLE_CHANCE", "1X", pHome + pDraw);
  add("DOUBLE_CHANCE", "X2", pAway + pDraw);
  add("DOUBLE_CHANCE", "12", pHome + pAway);
  // « Les deux équipes marquent » n'a d'intérêt que tant qu'une équipe n'a pas marqué.
  if (!(state.goalsHome > 0 && state.goalsAway > 0)) {
    add("BTTS", "YES", pBtts);
    add("BTTS", "NO", mass - pBtts);
  }
  const current = state.goalsHome + state.goalsAway;
  for (let extraGoals = 0; extraGoals <= 2; extraGoals += 1) {
    const lineInt = current + extraGoals; // ligne lineInt + 0,5
    if (lineInt > 9) break;
    let under = 0;
    for (let k = 0; k <= extraGoals; k += 1) under += totalDist[k]!;
    add("TOTAL_GOALS", `OVER_${lineInt}.5`, mass - under);
    add("TOTAL_GOALS", `UNDER_${lineInt}.5`, under);
  }

  return { minutesLeft: left, lambdaHome: lh, lambdaAway: la, candidates, pick: pickCandidate(candidates) };
}

/**
 * Pari conseillé :
 *  1. parmi les issues probables (55 % à 90 %) qui ont une cote, celle dont la valeur
 *     espérée (probabilité × cote) est la meilleure si elle est positive ;
 *  2. sinon l'issue la plus probable entre 55 % et 90 % (on évite les paris évidents) ;
 *  3. sinon la plus probable sous 97 %, puis la plus probable tout court.
 * À égalité, l'ordre des marchés (résultat, double chance, buts, BTTS) départage.
 */
export function pickCandidate(candidates: readonly Candidate[]): Candidate {
  const band = candidates.filter((c) => c.probability >= 0.55 && c.probability <= 0.9);
  const valued = band
    .filter((c) => c.odd !== null && c.probability * c.odd - 1 > 0)
    .sort((a, b) => b.probability * b.odd! - a.probability * a.odd!);
  if (valued[0]) return valued[0];
  const byProb = (list: readonly Candidate[]) => [...list].sort((a, b) => b.probability - a.probability)[0];
  return byProb(band) ?? byProb(candidates.filter((c) => c.probability <= 0.97)) ?? byProb(candidates)!;
}

/** Pourcentage entier affiché (1 à 99 : jamais de certitude). */
export function displayProbability(p: number): number {
  return clamp(Math.round(p * 100), 1, 99);
}
