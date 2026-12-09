/**
 * Analyse globale d'un combiné — calculs PURS, faits par le code (jamais par l'IA) :
 *  - probabilité combinée = produit des probabilités, réduite par prudence quand des
 *    matchs partagent la même compétition et le même créneau (conditions communes) ;
 *  - confiance calibrée, bornée de 5 à 90 %, plafonnée à 60 % si des données manquent ;
 *  - risque, match le plus faible, alternative plus sûre (le maillon faible remplacé
 *    par son alternative, probabilité recalculée).
 * L'IA peut rédiger le texte global, qui est rejeté s'il cite un autre chiffre que ceux-ci
 * (`checkSummaryText`) ; sinon le texte du code est utilisé (`templateSummaryText`).
 */

export type ComboRisk = "low" | "medium" | "high";

export interface ComboAlternative {
  market: string;
  selection: string;
  selectionLabel: string;
  probability: number; // 1-99
}

export interface SummaryLeg {
  fixtureId: number;
  label: string; // « Équipe A – Équipe B »
  competitionId: number;
  kickoffAt: string;
  market: string;
  selection: string;
  selectionLabel: string;
  probability: number; // 1-99
  confidence: number; // 5-90
  risk: ComboRisk;
  alternative: ComboAlternative | null;
  /** Données manquantes signalées (compositions, cotes, classement…). */
  dataGaps: readonly string[];
}

export interface ComboSummary {
  legs: number;
  /** Probabilité combinée en %, une décimale. */
  combinedProbability: number;
  /** Réduction de prudence appliquée (en %, relative). */
  correlationPenaltyPct: number;
  confidence: number;
  risk: ComboRisk;
  weakest: { fixtureId: number; label: string; probability: number } | null;
  saferAlternative: {
    fixtureId: number;
    label: string;
    market: string;
    selection: string;
    selectionLabel: string;
    probability: number;
    combinedProbability: number;
  } | null;
  dataGaps: boolean;
}

/** Réduction par paire de matchs de la même compétition joués à moins de 3 h d'écart. */
export const CORRELATION_PAIR_PENALTY = 0.02;
export const CORRELATION_MAX_PENALTY = 0.1;
const SAME_SLOT_MS = 3 * 60 * 60 * 1000;

export const CONFIDENCE_MIN = 5;
export const CONFIDENCE_MAX = 90;
export const CONFIDENCE_CAP_WITH_GAPS = 60;

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const round1 = (n: number) => Math.round(n * 10) / 10;

export function correlationPenalty(legs: readonly Pick<SummaryLeg, "competitionId" | "kickoffAt">[]): number {
  let pairs = 0;
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      const a = legs[i]!;
      const b = legs[j]!;
      if (a.competitionId !== b.competitionId) continue;
      const gap = Math.abs(Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt));
      if (Number.isFinite(gap) && gap < SAME_SLOT_MS) pairs += 1;
    }
  }
  return Math.min(pairs * CORRELATION_PAIR_PENALTY, CORRELATION_MAX_PENALTY);
}

/** Produit des probabilités (en %), avec réduction de prudence. */
export function combinedProbability(probabilities: readonly number[], penalty: number): number {
  if (probabilities.length === 0) return 0;
  const product = probabilities.reduce((acc, p) => acc * clamp(p, 1, 99) / 100, 1);
  return round1(product * (1 - penalty) * 100);
}

export function riskFromProbability(pct: number): ComboRisk {
  if (pct >= 35) return "low";
  if (pct >= 15) return "medium";
  return "high";
}

const RISK_RANK: Record<ComboRisk, number> = { low: 0, medium: 1, high: 2 };

export function summarizeCombo(legs: readonly SummaryLeg[]): ComboSummary | null {
  if (legs.length === 0) return null;
  const penalty = correlationPenalty(legs);
  const combined = combinedProbability(legs.map((l) => l.probability), penalty);
  const dataGaps = legs.some((l) => l.dataGaps.length > 0);

  // Confiance : moyenne des matchs, érodée par le nombre de matchs et les données manquantes.
  const mean = legs.reduce((a, l) => a + clamp(l.confidence, CONFIDENCE_MIN, CONFIDENCE_MAX), 0) / legs.length;
  const gapsCount = legs.filter((l) => l.dataGaps.length > 0).length;
  let confidence = mean * Math.pow(0.92, legs.length - 1) - 5 * gapsCount;
  if (dataGaps) confidence = Math.min(confidence, CONFIDENCE_CAP_WITH_GAPS);
  confidence = Math.round(clamp(confidence, CONFIDENCE_MIN, CONFIDENCE_MAX));

  // Risque : le plus élevé entre celui de la probabilité combinée et le pire match (− un cran).
  let risk = riskFromProbability(combined);
  const worstLeg = Math.max(...legs.map((l) => RISK_RANK[l.risk]));
  if (worstLeg === 2 && risk === "low") risk = "medium";

  const weakestLeg = legs.reduce((w, l) => (l.probability < w.probability ? l : w), legs[0]!);
  const weakest = legs.length > 1 || weakestLeg.probability < 60
    ? { fixtureId: weakestLeg.fixtureId, label: weakestLeg.label, probability: weakestLeg.probability }
    : null;

  let saferAlternative: ComboSummary["saferAlternative"] = null;
  if (weakestLeg.alternative && weakestLeg.alternative.probability > weakestLeg.probability) {
    const probs = legs.map((l) => (l === weakestLeg ? weakestLeg.alternative!.probability : l.probability));
    saferAlternative = {
      fixtureId: weakestLeg.fixtureId,
      label: weakestLeg.label,
      market: weakestLeg.alternative.market,
      selection: weakestLeg.alternative.selection,
      selectionLabel: weakestLeg.alternative.selectionLabel,
      probability: weakestLeg.alternative.probability,
      combinedProbability: combinedProbability(probs, penalty),
    };
  }

  return {
    legs: legs.length,
    combinedProbability: combined,
    correlationPenaltyPct: Math.round(penalty * 100),
    confidence,
    risk,
    weakest,
    saferAlternative,
    dataGaps,
  };
}

const RISK_LABEL: Record<ComboRisk, string> = { low: "faible", medium: "modéré", high: "élevé" };

const fmt = (n: number) => String(n).replace(".", ",");

/** Texte global rédigé par le code, à partir des seuls chiffres calculés (repli garanti). */
export function templateSummaryText(s: ComboSummary): string {
  const parts = [
    `Combiné de ${s.legs} matchs : probabilité estimée ${fmt(s.combinedProbability)} %, confiance ${s.confidence} %, risque ${RISK_LABEL[s.risk]}.`,
  ];
  if (s.weakest) parts.push(`Maillon le plus fragile : ${s.weakest.label} (${s.weakest.probability} %).`);
  if (s.saferAlternative) {
    parts.push(
      `Plus prudent : remplacer par « ${s.saferAlternative.selectionLabel} » (${s.saferAlternative.probability} %), soit ${fmt(s.saferAlternative.combinedProbability)} % pour l'ensemble.`,
    );
  }
  if (s.dataGaps) parts.push("Certaines données manquent : la confiance est volontairement plafonnée.");
  parts.push("Aucun gain n'est garanti.");
  return parts.join(" ");
}

export const SUMMARY_TEXT_MAX = 600;
const FORBIDDEN = /garanti|certain|certitude|s[uû]r à 100|sans risque|imperdable|gagnant assuré/i;

/** Nombres que le texte global peut citer : uniquement ceux calculés par le code. */
export function allowedSummaryNumbers(s: ComboSummary, legs: readonly SummaryLeg[]): Set<string> {
  const nums: number[] = [s.legs, s.combinedProbability, s.confidence, ...legs.map((l) => l.probability)];
  if (s.weakest) nums.push(s.weakest.probability);
  if (s.saferAlternative) nums.push(s.saferAlternative.probability, s.saferAlternative.combinedProbability);
  const set = new Set(nums.map((n) => String(n)));
  for (const l of legs) for (const m of `${l.selectionLabel} ${l.alternative?.selectionLabel ?? ""}`.matchAll(/\d+(?:[.,]\d+)?/g)) {
    set.add(m[0].replace(",", "."));
  }
  ["1", "2"].forEach((n) => set.add(n));
  return set;
}

/** Vérifie le texte global de l'IA ; renvoie le texte nettoyé ou null s'il doit être rejeté. */
export function checkSummaryText(text: unknown, s: ComboSummary, legs: readonly SummaryLeg[]): string | null {
  if (typeof text !== "string") return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 30 || clean.length > SUMMARY_TEXT_MAX) return null;
  if (FORBIDDEN.test(clean.replace(/aucun gain n'est garanti/gi, ""))) return null;
  const allowed = allowedSummaryNumbers(s, legs);
  for (const m of clean.matchAll(/\d+(?:[.,]\d+)?/g)) {
    if (!allowed.has(m[0].replace(",", "."))) return null;
  }
  return clean;
}
