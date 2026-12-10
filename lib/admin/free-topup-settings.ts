import { z } from "zod";
import { FREE_TOPUP_LIMITS } from "@/lib/subscriptions/free-topup";

/** Formulaire « Recharge libre » de /admin/tarifs (validé aussi côté SQL : bornes de private.free_topup_terms). */
export const freeTopupSettingsSchema = z
  .object({
    enabled: z.boolean(),
    min_xof: z.coerce
      .number({ error: "Minimum invalide." })
      .int({ error: "Minimum : nombre entier." })
      .min(FREE_TOPUP_LIMITS.minXof, { error: `Minimum : au moins ${FREE_TOPUP_LIMITS.minXof} F.` })
      .max(FREE_TOPUP_LIMITS.maxXof, { error: "Minimum trop élevé." }),
    max_xof: z.coerce
      .number({ error: "Maximum invalide." })
      .int({ error: "Maximum : nombre entier." })
      .min(FREE_TOPUP_LIMITS.minXof, { error: "Maximum trop bas." })
      .max(FREE_TOPUP_LIMITS.maxXof, { error: `Maximum : au plus ${FREE_TOPUP_LIMITS.maxXof} F.` }),
    xof_per_credit: z.coerce
      .number({ error: "Taux invalide." })
      .int({ error: "Taux : nombre entier de F CFA." })
      .min(1, { error: "Taux : au moins 1 F pour 1 crédit." })
      .max(FREE_TOPUP_LIMITS.maxXofPerCredit, { error: "Taux trop élevé." }),
  })
  .refine((v) => v.min_xof <= v.max_xof, { error: "Le minimum doit être inférieur ou égal au maximum.", path: ["max_xof"] })
  .refine((v) => Math.floor(v.min_xof / v.xof_per_credit) >= 1, {
    error: "Avec ce taux, le minimum ne donne aucun crédit : baissez le taux ou montez le minimum.",
    path: ["xof_per_credit"],
  });
export type FreeTopupSettings = z.infer<typeof freeTopupSettingsSchema>;

export const FREE_TOPUP_SETTING_KEYS = {
  enabled: "topup_free_enabled",
  min_xof: "topup_min_xof",
  max_xof: "topup_max_xof",
  xof_per_credit: "topup_xof_per_credit",
} as const satisfies Record<keyof FreeTopupSettings, string>;
