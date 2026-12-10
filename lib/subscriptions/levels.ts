/**
 * Configuration CENTRALE des offres côté interface (décision du porteur du
 * 01/12/2026) : 3 PACKS DE CRÉDITS à niveau (Starter, Standard, Premium ;
 * 6 crédits par pronostic, crédits valables 30 jours) et 1 ABONNEMENT mensuel
 * (Illimité). Ce module ne décide d'AUCUN droit : catégories, crédits, coût,
 * profondeur d'analyse et limite quotidienne sont lus et appliqués par la base
 * (subscription_plans, unlock_prediction, get_fixture_predictions).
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
    "Pronostics VIP : combiné",
    "Analyse globale : forces, faiblesses, absences confirmées",
    "Analyse multi-marchés",
  ],
  UNLIMITED: [
    "Toutes les catégories : Classiques, Premium et VIP",
    "Aucun crédit consommé (limite quotidienne anti-abus)",
    "Match complet : tous les pronostics d'un match en un clic",
    "Analyse experte complète de chaque match",
  ],
};

/** Seul ILLIMITÉ est un abonnement ; les autres formules sont des packs de crédits. */
export function isSubscriptionPlan(code: string | null | undefined): boolean {
  return code === "UNLIMITED";
}

/** « Pack Starter » / « Abonnement Illimité ». */
export function offerLabel(code: string | null | undefined): string {
  if (!isPlanCode(code)) return "Offre";
  return `${isSubscriptionPlan(code) ? "Abonnement" : "Pack"} ${PLAN_LABELS[code]}`;
}

/**
 * Libellé d'une commande : « Recharge libre (niveau du pack Starter) » quand la
 * commande de lot porte ses propres crédits (recharge à montant libre), sinon
 * le libellé de l'offre.
 */
export function orderLabel(order: { kind: string; plan_code: string | null; credits: number }): string {
  if (order.kind === "subscription" && order.credits > 0 && isPlanCode(order.plan_code)) {
    return `Recharge libre (niveau du pack ${PLAN_LABELS[order.plan_code]})`;
  }
  return offerLabel(order.plan_code);
}

/**
 * « 18 crédits ». Décision du porteur (07/12/2026) : les offres affichent
 * seulement les crédits, jamais le nombre de pronostics correspondant.
 */
export function packCreditsLabel(credits: number): string {
  return `${credits} crédit${credits > 1 ? "s" : ""}`;
}

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === "string" && (PLAN_CODES as readonly string[]).includes(value);
}

export function aiLevelLabel(level: string | null | undefined): string {
  return level && (AI_LEVELS as readonly string[]).includes(level) ? AI_LEVEL_LABELS[level as AiLevel] : "Complet";
}

/** « 12 crédits restants » / « Pronostics illimités ». */
export function quotaLabel(remaining: number | null | undefined, total: number | null | undefined): string {
  if (total === null || total === undefined) return "Pronostics illimités";
  const left = Math.max(0, remaining ?? 0);
  return `${left} crédit${left > 1 ? "s" : ""} restant${left > 1 ? "s" : ""} sur ${total}`;
}

/** Pack minimal qui inclut une catégorie (affichage : « Inclus dès le pack Standard »). */
export const MIN_PLAN_FOR_CATEGORY: Record<Category, PlanCode> = {
  classic: "STARTER",
  premium: "STANDARD",
  vip: "PREMIUM",
};

/** Libellé du niveau d'analyse affiché sur un pronostic débloqué. */
export function depthLabel(depth: string | null | undefined): string {
  return `Analyse ${aiLevelLabel(depth).toLowerCase()}`;
}
