/**
 * Prix du Combiné — miroir EXACT de la migration 20261210090000_combos.sql
 * (`public.combo_allocate_prices`, `private.combo_discount_pct`, `private.combo_plan`).
 * Toute modification se fait dans les deux, avec tests/fixtures/combo-pricing-cases.json.
 *
 * Le serveur (SQL) reste la seule source de vérité : ce module sert à afficher
 * et à tester ; le prix débité est toujours recalculé par la base.
 */

export type ComboMode = "prematch" | "live";

export interface ComboDiscount {
  minLegs: number;
  pct: number;
}

export interface ComboPricingSettings {
  prematchLegCost: number;
  liveSurcharge: number;
  regenLegCost: number;
  discounts: readonly ComboDiscount[];
}

export interface ComboLegPriceInput {
  mode: ComboMode | null; // null = match exclu (terminé, verrouillé)
  isRegen: boolean;
}

export interface ComboQuote {
  /** Prix de chaque match, dans l'ordre (0 pour un match exclu). */
  prices: number[];
  subtotal: number;
  discountPct: number;
  total: number;
  paidLegs: number;
}

export const MAX_DISCOUNT_PCT = 90;

const clampPct = (pct: number) => Math.min(Math.max(Math.trunc(pct), 0), MAX_DISCOUNT_PCT);

/** Prix de base d'un match : nouvelle analyse ou régénération, + supplément en direct. */
export function legBase(settings: ComboPricingSettings, leg: ComboLegPriceInput): number {
  if (leg.mode === null) return 0;
  const base = leg.isRegen ? settings.regenLegCost : settings.prematchLegCost;
  return base + (leg.mode === "live" ? settings.liveSurcharge : 0);
}

/** Plus forte remise applicable à `legs` matchs payants. */
export function discountPct(discounts: readonly ComboDiscount[], legs: number): number {
  let best = 0;
  for (const d of discounts) {
    if (d.minLegs <= legs) best = Math.max(best, clampPct(d.pct));
  }
  return best;
}

/**
 * Répartit la remise : total = ⌊somme × (100 − remise) / 100⌋ ; chaque match reçoit
 * ⌊base × total / somme⌋ ; le reste (+1) va aux premiers matchs payants, dans l'ordre.
 */
export function allocatePrices(bases: readonly number[], pct: number): number[] {
  if (bases.length === 0) return [];
  const clean = bases.map((b) => Math.max(Math.trunc(b), 0));
  const sum = clean.reduce((a, b) => a + b, 0);
  if (sum === 0) return clean.map(() => 0);
  const total = Math.floor((sum * (100 - clampPct(pct))) / 100);
  const out = clean.map((b) => Math.floor((b * total) / sum));
  let rest = total - out.reduce((a, b) => a + b, 0);
  let i = 0;
  while (rest > 0) {
    if ((clean[i] ?? 0) > 0) {
      out[i] = (out[i] ?? 0) + 1;
      rest -= 1;
    }
    i = (i + 1) % clean.length;
  }
  return out;
}

/** Devis complet : remise calculée sur le nombre de matchs payants (non exclus). */
export function quoteCombo(settings: ComboPricingSettings, legs: readonly ComboLegPriceInput[]): ComboQuote {
  const paid = legs.filter((l) => l.mode !== null);
  const bases = paid.map((l) => legBase(settings, l));
  const pct = discountPct(settings.discounts, paid.length);
  const allocated = allocatePrices(bases, pct);
  let j = 0;
  const prices = legs.map((l) => (l.mode === null ? 0 : (allocated[j++] ?? 0)));
  return {
    prices,
    subtotal: bases.reduce((a, b) => a + b, 0),
    discountPct: pct,
    total: allocated.reduce((a, b) => a + b, 0),
    paidLegs: paid.length,
  };
}
