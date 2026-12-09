import { z } from "zod";

/**
 * Schémas Zod du Combiné : entrées reçues du navigateur (identifiants seulement,
 * jamais de prix ni de contenu) et réponses des fonctions SQL. Module pur, testé.
 */

export const fixtureIdSchema = z.number().int().positive();
export const comboIdSchema = z.uuid();

/** Corps de POST /api/combos/[id]/generate. `expectedCredits` = montant CONFIRMÉ par l'utilisateur (vérifié en SQL). */
export const generateBodySchema = z.object({
  fixtureIds: z.array(fixtureIdSchema).min(1).max(8).optional(),
  idempotencyKey: z.uuid(),
  expectedCredits: z.number().int().min(0).max(10_000),
});
export type GenerateBody = z.infer<typeof generateBodySchema>;

/** Offre proposée quand le paiement est refusé (quota épuisé, niveau insuffisant). */
export const comboOfferSchema = z.enum(["pay_with_credits", "buy_pack", "upgrade"]);
export type ComboOffer = z.infer<typeof comboOfferSchema>;

/** Refus métier commun ({ ok:false, code, message }), jamais d'exception. */
export const comboRefusalSchema = z.object({
  ok: z.literal(false),
  code: z.string(),
  message: z.string().catch("Action impossible pour le moment."),
  offer: comboOfferSchema.optional().catch(undefined),
  retry_after: z.number().optional().catch(undefined),
});
export type ComboRefusal = z.infer<typeof comboRefusalSchema>;

const legModeSchema = z.enum(["prematch", "live"]).catch("prematch");

export const startedLegSchema = z.object({
  id: z.uuid(),
  fixture_id: z.number(),
  mode: legModeSchema,
  status: z.string(),
  reason: z.string().nullable().optional(),
  credits: z.number().int(),
});

export const startResultSchema = z.discriminatedUnion("existing", [
  z.object({
    ok: z.literal(true),
    existing: z.literal(false),
    version_id: z.uuid(),
    version_no: z.number().int(),
    credits: z.number().int(),
    legs: z.array(startedLegSchema),
  }),
  z.object({ ok: z.literal(true), existing: z.literal(true), version_id: z.uuid(), credits: z.number().int(), status: z.string() }),
]);
export type StartResult = z.infer<typeof startResultSchema>;

export const quoteLegSchema = z.object({
  fixture_id: z.number(),
  mode: legModeSchema,
  status: z.string(),
  reason: z.string().nullable().optional(),
  credits: z.number().int().optional(),
  base: z.number().int().optional(),
  via: z.string().nullable().optional(),
  is_regen: z.boolean().optional(),
  forced_market: z.string().nullable().optional(),
});

export const quoteBalanceSchema = z.object({
  pack_credits: z.number().int(),
  subscription: z
    .object({ plan_code: z.string(), legs_left: z.number().int().nullable(), regens_left: z.number().int().nullable() })
    .nullable(),
});
export type QuoteBalance = z.infer<typeof quoteBalanceSchema>;

export const quoteSchema = z.object({
  ok: z.literal(true),
  kind: z.string(),
  legs: z.array(quoteLegSchema),
  subtotal: z.number().int(),
  discount_pct: z.number().int(),
  total: z.number().int(),
  credits: z.number().int(),
  via: z.string().nullable(),
  balance: quoteBalanceSchema,
});
export type ComboQuote = z.infer<typeof quoteSchema>;

/** Refus d'un devis : la base renvoie aussi le solde et, quand c'est possible, le détail du prix. */
export const quoteRefusalSchema = comboRefusalSchema.extend({
  balance: quoteBalanceSchema.optional().catch(undefined),
  total: z.number().int().optional().catch(undefined),
  legs: z.array(quoteLegSchema).optional().catch(undefined),
});
export type ComboQuoteRefusal = z.infer<typeof quoteRefusalSchema>;

export type QuoteResult = { ok: true; quote: ComboQuote } | ({ ok: false } & Omit<ComboQuoteRefusal, "ok">);

const UNAVAILABLE: ComboRefusal = { ok: false, code: "UNAVAILABLE", message: "Le Combiné est momentanément indisponible." };

/** Traduit la réponse d'une fonction SQL du Combiné (pure, testée). */
export function parseRefusal(data: unknown): ComboRefusal {
  const parsed = comboRefusalSchema.safeParse(data);
  return parsed.success ? parsed.data : UNAVAILABLE;
}

export function parseQuote(data: unknown): QuoteResult {
  const ok = quoteSchema.safeParse(data);
  if (ok.success) return { ok: true, quote: ok.data };
  const refusal = quoteRefusalSchema.safeParse(data);
  if (refusal.success) {
    const { ok: _ok, ...rest } = refusal.data;
    void _ok;
    return { ok: false, ...rest };
  }
  return UNAVAILABLE;
}

export function parseStart(data: unknown): { ok: true; result: StartResult } | ComboRefusal {
  const ok = startResultSchema.safeParse(data);
  if (ok.success) return { ok: true, result: ok.data };
  return parseRefusal(data);
}

/** Réponse simple des fonctions de gestion (create_combo, add_combo_leg…). */
export const manageResultSchema = z.object({ ok: z.literal(true), combo_id: z.uuid().optional() }).loose();

/** Statut HTTP d'un refus au démarrage de la génération. */
export function refusalHttpStatus(code: string): number {
  switch (code) {
    case "NOT_AUTHENTICATED":
      return 401;
    case "BANNED":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "PRICE_CHANGED":
    case "ARCHIVED":
      return 409;
    case "COOLDOWN":
      return 429;
    case "QUOTA_EXHAUSTED":
    case "PLAN_REQUIRED":
    case "DAILY_LIMIT":
    case "INSUFFICIENT_CREDITS":
    case "NO_SUBSCRIPTION":
      return 402;
    case "MAINTENANCE":
    case "DISABLED":
    case "UNAVAILABLE":
      return 503;
    default:
      return 422;
  }
}
