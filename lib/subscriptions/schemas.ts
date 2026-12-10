import { z } from "zod";
import { MOBILE_MONEY_NETWORK_INFO, MOBILE_MONEY_NETWORKS } from "@/lib/payments/types";
import { MOBILE_MONEY_PHONE_RULES, normalizeMobileMoneyPhone, normalizePaymentCode } from "@/lib/payments/mobile-money";
import { AI_LEVELS, CATEGORIES, PLAN_CODES } from "./levels";

/** Réponses des fonctions SQL d'abonnement, validées avant usage. */

export const planCodeSchema = z.enum(PLAN_CODES);
export const aiLevelSchema = z.enum(AI_LEVELS);
export const categorySchema = z.enum(CATEGORIES);

/** Entrée de l'achat : UNIQUEMENT la formule choisie. Le prix est lu en base. */
export const startSubscriptionSchema = z.object({ planCode: planCodeSchema });

/** Recharge libre : UNIQUEMENT le montant (entier, F CFA). Crédits et niveau sont calculés en base. */
export const startFreeTopupSchema = z.object({
  amountXof: z.coerce
    .number({ error: "Indiquez un montant." })
    .int({ error: "Le montant doit être un nombre entier de F CFA." })
    .positive({ error: "Indiquez un montant." })
    .max(100_000_000, { error: "Montant trop élevé." }),
});

export const startFreeTopupResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    topup_id: z.uuid(),
    plan_code: planCodeSchema,
    plan_name: z.string(),
    amount_xof: z.number().int().positive(),
    credits: z.number().int().positive(),
    duration_days: z.number().int().positive(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.string(),
    message: z.string().optional(),
    min_xof: z.number().int().optional(),
    max_xof: z.number().int().optional(),
  }),
]);

/**
 * Paiement mobile money (SasPay) : réseau d'un pays où PRONEX encaisse (XOF),
 * numéro du payeur normalisé selon le pays DU RÉSEAU (+<indicatif><numéro>),
 * code de paiement exigé seulement pour les réseaux à OTP préalable (Orange CI / BF).
 */
export const mobileMoneySchema = z
  .object({
    network: z.enum(MOBILE_MONEY_NETWORKS, { error: "Choisissez votre réseau mobile money." }),
    phone: z.string({ error: "Indiquez votre numéro mobile money." }).trim(),
    otp: z.string().trim().max(20).optional(),
  })
  .transform((value, ctx) => {
    const { country, preOtp } = MOBILE_MONEY_NETWORK_INFO[value.network];
    const rule = MOBILE_MONEY_PHONE_RULES[country];
    const phone = normalizeMobileMoneyPhone(country, value.phone);
    if (!phone) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: `Numéro invalide pour ce réseau : ${rule.hint} (ex. ${rule.example}).` });
      return z.NEVER;
    }
    if (!preOtp) return { network: value.network, phone };
    const otp = normalizePaymentCode(value.otp ?? "");
    if (!otp) {
      ctx.addIssue({ code: "custom", path: ["otp"], message: "Saisissez le code de paiement Orange Money généré sur votre téléphone." });
      return z.NEVER;
    }
    return { network: value.network, phone, otp };
  });

export const planSchema = z.object({
  code: planCodeSchema,
  name: z.string(),
  price_xof: z.number().int().positive(),
  duration_days: z.number().int().positive(),
  ai_level: aiLevelSchema,
  categories: z.array(categorySchema),
  /** Pack : crédits du pack ; abonnement : null. */
  monthly_quota: z.number().int().positive().nullable(),
  kind: z.enum(["pack", "subscription"]),
  unit_cost: z.number().int().nonnegative(),
  daily_unlock_limit: z.number().int().positive(),
  description: z.string().nullable(),
  sort_order: z.number().int(),
});
export type Plan = z.infer<typeof planSchema>;

export const subscriptionSchema = z.object({
  id: z.uuid(),
  plan_code: planCodeSchema,
  kind: z.enum(["pack", "subscription"]),
  unit_cost: z.number().int().nonnegative(),
  ai_level: aiLevelSchema,
  categories: z.array(categorySchema),
  quota_total: z.number().int().positive().nullable(),
  quota_used: z.number().int().nonnegative(),
  starts_at: z.string(),
  ends_at: z.string(),
});
export type Subscription = z.infer<typeof subscriptionSchema>;

export const startSubscriptionResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    topup_id: z.uuid(),
    plan_code: planCodeSchema,
    plan_name: z.string(),
    amount_xof: z.number().int().positive(),
    duration_days: z.number().int().positive(),
  }),
  z.object({ ok: z.literal(false), code: z.string(), message: z.string().optional() }),
]);

const SUBSCRIPTION_ERRORS: Record<string, string> = {
  NOT_AUTHENTICATED: "Connectez-vous pour acheter un pack ou vous abonner.",
  BANNED: "Votre compte est suspendu : l'achat est impossible.",
  MAINTENANCE: "Les achats sont momentanément suspendus pour maintenance. Réessayez plus tard.",
  NOT_AVAILABLE: "Cette offre n'est plus disponible.",
  TOO_MANY_PENDING: "Trop de paiements en attente. Réessayez dans une heure.",
  PAYMENT_DISABLED: "Ce moyen de paiement est momentanément désactivé.",
  AMOUNT_TOO_LOW: "Ce montant est inférieur au minimum de recharge.",
  AMOUNT_TOO_HIGH: "Ce montant dépasse le maximum autorisé pour une recharge.",
};

export function subscriptionErrorMessage(code: string | undefined): string {
  return (code && SUBSCRIPTION_ERRORS[code]) || "Impossible de démarrer l'achat. Aucun montant n'a été débité. Réessayez.";
}

export const planStatsSchema = z.object({
  ok: z.literal(true),
  plans: z.array(
    z.object({
      code: planCodeSchema,
      name: z.string(),
      kind: z.enum(["pack", "subscription"]),
      active: z.number().int(),
      credits_expired: z.number().int(),
      total: z.number().int(),
      revenue_xof: z.number(),
      unlocks_30d: z.number().int(),
      generations_30d: z.number().int(),
      ai_cost_usd_30d: z.number(),
    }),
  ),
});
export type PlanStats = z.infer<typeof planStatsSchema>["plans"][number];
