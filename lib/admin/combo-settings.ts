import { z } from "zod";

/**
 * Réglages du Combiné modifiables par l'administration (validation pure, testée).
 * Les combinés déjà payés gardent leur prix : seules les nouvelles générations changent.
 */

const int = (min: number, max: number, label: string) => z.coerce.number({ message: `${label} : nombre attendu.` }).int(`${label} : nombre entier.`).min(min, `${label} : ${min} minimum.`).max(max, `${label} : ${max} maximum.`);

export const comboSettingsSchema = z
  .object({
    prematch_leg_cost: int(1, 1000, "Prix d'un match avant-match"),
    live_surcharge: int(0, 1000, "Supplément direct"),
    regen_leg_cost: int(1, 1000, "Prix d'une régénération"),
    min_legs: int(2, 20, "Minimum de matchs"),
    max_legs: int(2, 20, "Maximum de matchs"),
    discount_min_legs: int(2, 20, "Remise à partir de"),
    discount_pct: int(0, 50, "Remise"),
    regen_cooldown_prematch_s: int(0, 3600, "Délai de régénération avant-match"),
    regen_cooldown_live_s: int(0, 3600, "Délai de régénération en direct"),
    cache_ttl_prematch_s: int(0, 86_400, "Cache avant-match"),
    cache_ttl_live_s: int(0, 600, "Cache direct"),
    leg_timeout_prematch_ms: int(3000, 45_000, "Délai d'un match avant-match"),
    leg_timeout_live_ms: int(1000, 30_000, "Délai d'un match en direct"),
    is_enabled: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  })
  .refine((v) => v.min_legs <= v.max_legs, { message: "Le minimum de matchs dépasse le maximum." });

export type ComboSettingsInput = z.infer<typeof comboSettingsSchema>;

/** Valeurs enregistrées en base (la remise devient le tableau `discounts`). */
export function toComboSettingsRow(input: ComboSettingsInput) {
  const { discount_min_legs, discount_pct, ...rest } = input;
  return { ...rest, discounts: discount_pct > 0 ? [{ min_legs: discount_min_legs, pct: discount_pct }] : [] };
}
