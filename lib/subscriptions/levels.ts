/**
 * Configuration CENTRALE des abonnements côté interface (décision du porteur
 * du 01/12/2026). Elle ne décide d'AUCUN droit : les droits réels (catégories,
 * quota, profondeur d'analyse, limite quotidienne) sont lus et appliqués par la
 * base (subscription_plans, unlock_prediction, get_fixture_predictions).
 * Ce module ne sert qu'à nommer et décrire ces niveaux en français.
 */

export const PLAN_CODES = ["STARTER", "STANDARD", "PREMIUM", "UNLIMITED"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const AI_LEVELS = ["essential", "intermediate", "advanced", "expert"] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

export const CATEGORIES = ["classic", "premium", "vip"] as const;
export type Category = (typeof CATEGORIES)[number];

export const AI_LEVEL_LABELS: Record<AiLevel, string> = {
  essential: "Essentiel",
  intermediate: "Intermédiaire",
  advanced: "Avancé",
  expert: "Expert",
};

export const CATEGORY_LABELS: Record<Category, string> = {
  classic: "Classiques",
  premium: "Premium",
  vip: "VIP",
};

/** Libellé public d'une formule (les codes techniques restent en anglais). */
export const PLAN_LABELS: Record<PlanCode, string> = {
  STARTER: "Starter",
  STANDARD: "Standard",
  PREMIUM: "Premium",
  UNLIMITED: "Illimité",
};

/**
 * Capacités annoncées pour chaque formule (cumulatives). Formulées pour rester
 * honnêtes : l'IA n'utilise que les données disponibles et le signale sinon.
 */
export const PLAN_FEATURES: Record<PlanCode, readonly string[]> = {
  STARTER: [
    "Pronostics classiques par IA (1N2, double chance, buts, les deux équipes marquent)",
    "Forme récente et confrontations directes",
    "Statistiques essentielles et analyse des buts",
    "Justification courte et niveau de confiance",
  ],
  STANDARD: [
    "Tout Starter",
    "Pronostics Premium : score exact, mi-temps, handicap, corners, cartons",
    "Justification détaillée de chaque choix de l'IA",
    "Analyse statistique enrichie",
  ],
  PREMIUM: [
    "Tout Standard",
    "Pronostics VIP : combiné et analyse complète du match",
    "Analyse globale : forces, faiblesses, absences confirmées",
    "Analyse multi-marchés",
  ],
  UNLIMITED: [
    "Toutes les catégories : Classiques, Premium et VIP",
    "Aucun quota mensuel (limite quotidienne anti-abus)",
    "Analyse experte complète de chaque match",
    "Historique et performances",
  ],
};

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === "string" && (PLAN_CODES as readonly string[]).includes(value);
}

export function aiLevelLabel(level: string | null | undefined): string {
  return level && (AI_LEVELS as readonly string[]).includes(level) ? AI_LEVEL_LABELS[level as AiLevel] : "Complet";
}

/** « 7 pronostics restants » / « Illimité ». */
export function quotaLabel(remaining: number | null | undefined, total: number | null | undefined): string {
  if (total === null || total === undefined) return "Pronostics illimités";
  const left = Math.max(0, remaining ?? 0);
  return `${left} pronostic${left > 1 ? "s" : ""} restant${left > 1 ? "s" : ""} sur ${total}`;
}

/** Formule minimale qui inclut une catégorie (affichage : « Inclus dès Standard »). */
export const MIN_PLAN_FOR_CATEGORY: Record<Category, PlanCode> = {
  classic: "STARTER",
  premium: "STANDARD",
  vip: "PREMIUM",
};

/** Libellé du niveau d'analyse affiché sur un pronostic débloqué. */
export function depthLabel(depth: string | null | undefined): string {
  return `Analyse ${aiLevelLabel(depth).toLowerCase()}`;
}
