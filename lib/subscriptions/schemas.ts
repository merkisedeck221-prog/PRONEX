import { z } from "zod";
import { MOBILE_MONEY_NETWORKS } from "@/lib/payments/types";
import { normalizeBeninPhone } from "@/lib/payments/mobile-money";
import { AI_LEVELS, CATEGORIES, PLAN_CODES } from "./levels";

/** Réponses des fonctions SQL d'abonnement, validées avant usage. */

export const planCodeSchema = z.enum(PLAN_CODES);
export const aiLevelSchema = z.enum(AI_LEVELS);
export const categorySchema = z.enum(CATEGORIES);

/** Entrée de l'achat : UNIQUEMENT la formule choisie. Le prix est lu en base. */
export const startSubscriptionSchema = z.object({ planCode: planCodeSchema });

/** Paiement mobile money (SasPay) : réseau du Bénin et numéro du payeur, normalisé en +229XXXXXXXXXX. */
export const mobileMoneySchema = z.object({
  network: z.enum(MOBILE_MONEY_NETWORKS, { error: "Choisissez votre réseau : MTN, Moov ou Celtiis." }),
  phone: z
    .string({ error: "Indiquez votre numéro mobile money." })
    .trim()
    .transform((value, ctx) => {
      const phone = normalizeBeninPhone(value);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "Numéro béninois attendu : 10 chiffres commençant par 01 (ex. 01 97 00 00 00)." });
        return z.NEVER;
      }
      return phone;
    }),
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
