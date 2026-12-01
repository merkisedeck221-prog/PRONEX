import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * SasPay (https://docs.saspay.me) : fonctions PURES et schémas, testés sans réseau.
 * Le fournisseur (saspay.ts) les combine avec fetch, la clé API et le secret du webhook.
 *
 * Références de la spécification OpenAPI (faisant foi) :
 *   POST /checkout-sessions/              création de la page de paiement hébergée
 *   GET  /checkout-sessions/{id}/status/  statut revérifié côté passerelle
 *   GET  /checkout-sessions/              liste (retrouver la session d'une transaction)
 *   GET  /payments/{payment_id}/verify/   statut, montants et devise d'une transaction
 * Webhook : X-Webhook-Signature = hex HMAC-SHA256(secret, `${X-Webhook-Timestamp}.${corps brut}`).
 */

export const SASPAY_SANDBOX_URL = "https://sandbox-api.saspay.me/api/v1";
export const SASPAY_LIVE_URL = "https://api.saspay.me/api/v1";

export const SASPAY_SIGNATURE_HEADER = "x-webhook-signature";
export const SASPAY_TIMESTAMP_HEADER = "x-webhook-timestamp";
export const SASPAY_EVENT_HEADER = "x-webhook-event";
/** Âge maximal d'une notification (recommandation SasPay : 5 minutes). */
export const SASPAY_SIGNATURE_TOLERANCE_SECONDS = 300;

export type SaspaySignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "expired" | "invalid" };

export function signSaspayPayload(secret: string, timestamp: number | string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** Contrôle de l'âge PUIS de la signature, sur le corps brut, en temps constant. */
export function verifySaspaySignature(
  secret: string,
  headers: { signature: string | null; timestamp: string | null },
  body: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): SaspaySignatureCheck {
  if (!headers.signature || !headers.timestamp) return { ok: false, reason: "missing" };
  if (!/^\d{1,12}$/.test(headers.timestamp) || !/^[0-9a-f]{64}$/.test(headers.signature)) return { ok: false, reason: "malformed" };
  if (Math.abs(nowSeconds - Number(headers.timestamp)) > SASPAY_SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: "expired" };
  const expected = Buffer.from(signSaspayPayload(secret, headers.timestamp, body));
  const received = Buffer.from(headers.signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { ok: false, reason: "invalid" };
  return { ok: true };
}

/** Montant décimal SasPay (« 2000.00 ») → francs CFA entiers ; null si non entier ou invalide. */
export function decimalToXof(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
  const [units, cents = "0"] = text.split(".");
  if (Number(cents) !== 0) return null;
  return Number(units);
}

/** Francs CFA entiers → montant décimal attendu par l'API (« 2000.00 »). Jamais de flottant. */
export function xofToDecimal(amount: number): string {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Montant XOF entier et positif attendu.");
  return `${amount}.00`;
}

/** Réponses : enveloppe { success, data } ou objet direct selon l'endpoint. */
export function unwrapSaspay(json: unknown): unknown {
  if (json && typeof json === "object" && "success" in json && "data" in json) {
    return (json as { success: unknown; data: unknown }).success === true ? (json as { data: unknown }).data : null;
  }
  return json;
}

const id = z.string().min(1).max(200);

export const checkoutSessionSchema = z.object({
  id,
  checkout_url: z.url(),
  status: z.string(),
});

export const checkoutStatusSchema = z.object({
  id,
  status: z.string(),
  transaction_id: z.string().nullable().optional(),
  transaction_status: z.string().nullable().optional(),
});

/** Champ `transaction` d'une session : identifiant ou objet selon la version de l'API. */
const sessionTransaction = z
  .union([z.string(), z.object({ id: z.string() }).loose(), z.null()])
  .optional()
  .transform((t) => (t === null || t === undefined ? null : typeof t === "string" ? t : t.id));

export const checkoutListSchema = z.object({
  results: z.array(z.object({ id, transaction: sessionTransaction, metadata: z.record(z.string(), z.unknown()).nullable().optional() }).loose()),
});

export const paymentVerifySchema = z.object({
  id,
  status: z.string(),
  requested_amount: z.union([z.string(), z.number()]).optional(),
  net_amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
});

export const webhookEnvelopeSchema = z.object({
  event: z.string().min(1).max(100),
  data: z.object({ id: z.string().min(1).max(200).optional(), status: z.string().optional() }).loose(),
});

/** Statut final d'une session de checkout : SUCCESS = payé ; le reste n'est jamais crédité. */
export function sessionPaymentStatus(status: z.infer<typeof checkoutStatusSchema>): "succeeded" | "pending" | "failed" {
  if (status.status === "PAID" && status.transaction_status === "SUCCESS") return "succeeded";
  if (["EXPIRED", "CANCELLED", "FAILED"].includes(status.status)) return "failed";
  return "pending";
}
