import { z } from "zod";
import type { PlanCode } from "./levels";

/**
 * Recharge libre (10/12/2026, décision du porteur). Ce module ne sert qu'à
 * L'AFFICHAGE : la base recalcule tout dans `start_free_topup` (crédits =
 * montant ÷ taux arrondi à l'entier inférieur ; niveau selon le montant :
 * ≥ prix du pack Premium → Premium, ≥ prix du pack Standard → Standard, sinon
 * Starter). Toute modification se fait ici, dans la fonction SQL
 * `private.free_topup_plan` / `start_free_topup` et dans
 * `tests/fixtures/free-topup-cases.json` (test croisé).
 */
export const freeTopupTermsSchema = z.object({
  enabled: z.boolean(),
  min_xof: z.number().int().positive(),
  max_xof: z.number().int().positive(),
  xof_per_credit: z.number().int().positive(),
  standard_xof: z.number().int().positive().nullable(),
  premium_xof: z.number().int().positive().nullable(),
});
export type FreeTopupTerms = z.infer<typeof freeTopupTermsSchema>;

export type FreeTopupQuote =
  | { ok: true; amountXof: number; credits: number; planCode: Extract<PlanCode, "STARTER" | "STANDARD" | "PREMIUM"> }
  | { ok: false; code: "INVALID_AMOUNT" | "AMOUNT_TOO_LOW" | "AMOUNT_TOO_HIGH" | "NOT_AVAILABLE" };

export function freeTopupPlan(amountXof: number, terms: Pick<FreeTopupTerms, "standard_xof" | "premium_xof">) {
  if (terms.premium_xof !== null && amountXof >= terms.premium_xof) return "PREMIUM" as const;
  if (terms.standard_xof !== null && amountXof >= terms.standard_xof) return "STANDARD" as const;
  return "STARTER" as const;
}

export function quoteFreeTopup(amountXof: number, terms: FreeTopupTerms): FreeTopupQuote {
  if (!terms.enabled) return { ok: false, code: "NOT_AVAILABLE" };
  if (!Number.isSafeInteger(amountXof) || amountXof <= 0) return { ok: false, code: "INVALID_AMOUNT" };
  if (amountXof < terms.min_xof) return { ok: false, code: "AMOUNT_TOO_LOW" };
  if (amountXof > terms.max_xof) return { ok: false, code: "AMOUNT_TOO_HIGH" };
  const credits = Math.floor(amountXof / terms.xof_per_credit);
  if (credits < 1) return { ok: false, code: "AMOUNT_TOO_LOW" };
  return { ok: true, amountXof, credits, planCode: freeTopupPlan(amountXof, terms) };
}

/** Bornes cohérentes pour l'administration (vérifiées aussi par le Zod de l'action admin). */
export const FREE_TOPUP_LIMITS = { minXof: 100, maxXof: 5_000_000, maxXofPerCredit: 100_000 } as const;
