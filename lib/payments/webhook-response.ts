import { z } from "zod";

/**
 * Traduction PURE (testée) du résultat de apply_payment() en réponse HTTP pour
 * le fournisseur. Règle : 2xx dès que la notification est ENREGISTRÉE (le
 * fournisseur ne doit pas la renvoyer en boucle), même si elle est mise de côté
 * pour vérification ; 4xx seulement si elle est inexploitable.
 */

export const applyPaymentResultSchema = z
  .object({
    ok: z.boolean(),
    code: z.string().optional(),
    status: z.string().optional(),
    already_processed: z.boolean().optional(),
    duplicate: z.boolean().optional(),
    review: z.boolean().optional(),
  })
  .passthrough();

export type ApplyPaymentResult = z.infer<typeof applyPaymentResultSchema>;

export type WebhookReply = { status: number; body: Record<string, unknown> };

export function webhookReply(result: ApplyPaymentResult): WebhookReply {
  if (result.ok && result.duplicate) {
    return { status: 200, body: { ok: true, duplicate: true, alreadyProcessed: true } };
  }
  if (result.ok) {
    return { status: 200, body: { ok: true, status: result.status, alreadyProcessed: result.already_processed === true } };
  }
  if (result.review) {
    // Montant / devise inattendus ou paiement après un échec : enregistré, AUCUN crédit, à vérifier.
    return { status: 202, body: { ok: false, review: true, code: result.code } };
  }
  if (result.code === "UNKNOWN_TOPUP") return { status: 404, body: { ok: false, error: "Recharge inconnue." } };
  if (result.code === "INVALID_INPUT") return { status: 400, body: { ok: false, error: "Notification incomplète." } };
  return { status: 422, body: { ok: false, error: "Recharge non applicable." } };
}
