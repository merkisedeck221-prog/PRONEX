import "server-only";

import { getServerEnvKeys } from "@/lib/env";
import {
  SASPAY_LIVE_URL,
  SASPAY_SIGNATURE_HEADER,
  SASPAY_TIMESTAMP_HEADER,
  checkoutListSchema,
  checkoutSessionSchema,
  checkoutStatusSchema,
  decimalToXof,
  paymentVerifySchema,
  sessionPaymentStatus,
  unwrapSaspay,
  verifySaspaySignature,
  webhookEnvelopeSchema,
  xofToDecimal,
} from "./saspay-api";
import {
  PaymentConfigError,
  WebhookIgnoredError,
  WebhookVerificationError,
  type CreateCheckoutInput,
  type CreateCheckoutResult,
  type PaymentProvider,
  type PaymentStatus,
  type WebhookResult,
} from "./types";

/**
 * SasPay : page de paiement hébergée (mobile money MTN / Moov / Celtiis, carte).
 * - Frais payés par le CLIENT (décision du porteur, 01/12/2026) : fee_charge_mode = ADD_ON.
 * - Seul un webhook dont la signature ET l'âge sont valides est traité ; la
 *   transaction est alors relue chez SasPay avec la clé secrète (statut, montant,
 *   devise) et sa session retrouvée : rien n'est cru sur parole.
 * - Un échec n'est jamais appliqué automatiquement : sur la page SasPay le client
 *   peut réessayer, et un « payé après échec » ne serait plus crédité.
 * Documentation : https://docs.saspay.me (spécification OpenAPI faisant foi).
 */

type SaspayConfig = { apiKey: string; webhookSecret: string | null; baseUrl: string };

function config(): SaspayConfig {
  const env = getServerEnvKeys(["SASPAY_API_KEY", "SASPAY_WEBHOOK_SECRET", "SASPAY_API_URL"]);
  if (!env.SASPAY_API_KEY) throw new PaymentConfigError("SASPAY_API_KEY manquante : paiement SasPay indisponible.");
  return { apiKey: env.SASPAY_API_KEY, webhookSecret: env.SASPAY_WEBHOOK_SECRET ?? null, baseUrl: env.SASPAY_API_URL };
}

const TIMEOUT_MS = 15_000;

async function call(path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<unknown> {
  const { apiKey, baseUrl } = config();
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    // Jamais la clé ni le corps complet dans les journaux : code HTTP et code d'erreur seulement.
    let code = "";
    try {
      const json = JSON.parse(text) as { error?: { code?: string }; code?: string };
      code = json.error?.code ?? (typeof json.code === "string" ? json.code : "");
    } catch {
      /* corps non JSON */
    }
    throw new Error(`SasPay ${init.method ?? "GET"} ${path.split("?")[0]} : HTTP ${response.status}${code ? ` (${code})` : ""}`);
  }
  return unwrapSaspay(text ? JSON.parse(text) : null);
}

function appOrigin(): string {
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  if (!origin) throw new PaymentConfigError("NEXT_PUBLIC_APP_URL manquante : URL de retour SasPay impossible.");
  return origin.replace(/\/$/, "");
}

/** Statut d'une session, revérifié par SasPay auprès de la passerelle. */
async function sessionStatus(sessionId: string) {
  const parsed = checkoutStatusSchema.safeParse(await call(`/checkout-sessions/${encodeURIComponent(sessionId)}/status/`));
  if (!parsed.success) throw new Error("SasPay : statut de session illisible");
  return parsed.data;
}

/** Session de checkout qui a produit une transaction (parmi les plus récentes). */
async function findSessionOfTransaction(transactionId: string): Promise<string | null> {
  for (const status of ["PAID", ""]) {
    const query = new URLSearchParams({ page_size: "100", ...(status ? { status } : {}) });
    const parsed = checkoutListSchema.safeParse(await call(`/checkout-sessions/?${query}`));
    if (!parsed.success) throw new Error("SasPay : liste des sessions illisible");
    const match = parsed.data.results.find((s) => s.transaction === transactionId);
    if (match) return match.id;
  }
  return null;
}

export const saspayProvider: PaymentProvider = {
  name: "saspay",
  get isTest() {
    try {
      return config().baseUrl !== SASPAY_LIVE_URL;
    } catch {
      return true;
    }
  },

  async createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const returnUrl = `${appOrigin()}${input.returnUrl.startsWith("/") ? input.returnUrl : `/${input.returnUrl}`}`;
    const created = checkoutSessionSchema.safeParse(
      await call("/checkout-sessions/", {
        method: "POST",
        body: {
          amount: xofToDecimal(input.amountXof),
          currency: "XOF",
          country: "BJ",
          description: input.description.slice(0, 200),
          customer_email: input.user.email ?? `client-${input.user.id}@pronex.invalid`,
          customer_name: input.user.displayName.slice(0, 100) || "Client PRONEX",
          ...(input.user.phone ? { customer_phone: input.user.phone } : {}),
          return_url: returnUrl,
          fee_charge_mode: "ADD_ON",
          metadata: { topup_id: input.topupId },
        },
      }),
    );
    if (!created.success) throw new Error("SasPay : réponse de création de session illisible");
    return { providerRef: created.data.id, redirectUrl: created.data.checkout_url };
  },

  async handleWebhook(request: Request): Promise<WebhookResult> {
    const { webhookSecret } = config();
    if (!webhookSecret) throw new PaymentConfigError("SASPAY_WEBHOOK_SECRET manquant : webhooks SasPay refusés.");
    const body = await request.text(); // corps BRUT : la signature porte sur lui
    const check = verifySaspaySignature(
      webhookSecret,
      { signature: request.headers.get(SASPAY_SIGNATURE_HEADER), timestamp: request.headers.get(SASPAY_TIMESTAMP_HEADER) },
      body,
    );
    if (!check.ok) throw new WebhookVerificationError(`Signature SasPay ${check.reason}`);

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new WebhookVerificationError("Corps JSON invalide");
    }
    const envelope = webhookEnvelopeSchema.safeParse(json);
    if (!envelope.success) throw new WebhookVerificationError("Notification SasPay mal formée");
    // Seul un encaissement réussi crédite. Les échecs et les autres événements sont ignorés :
    // le client peut réessayer sur la page SasPay, et la recharge reste « en attente ».
    if (envelope.data.event !== "transaction.success") throw new WebhookIgnoredError(`Événement ${envelope.data.event} ignoré`);
    const transactionId = envelope.data.data.id;
    if (!transactionId) throw new WebhookVerificationError("Identifiant de transaction absent");

    // Relecture chez SasPay (clé secrète) : statut, montant demandé, devise.
    const verified = paymentVerifySchema.safeParse(await call(`/payments/${encodeURIComponent(transactionId)}/verify/`));
    if (!verified.success) throw new Error("SasPay : vérification de la transaction illisible");
    if (verified.data.status !== "SUCCESS") throw new WebhookIgnoredError(`Transaction ${verified.data.status}`);

    const sessionId = await findSessionOfTransaction(verified.data.id);
    if (!sessionId) throw new WebhookIgnoredError("Transaction sans session de checkout PRONEX");

    return {
      providerRef: sessionId,
      status: "succeeded",
      eventId: `transaction.success:${verified.data.id}`,
      // Prix demandé (= prix de l'offre) ; les frais ADD_ON sont payés en plus par le client.
      amountXof: decimalToXof(verified.data.requested_amount ?? verified.data.net_amount),
      currency: verified.data.currency ?? null,
    };
  },

  /** Revérification avant tout crédit (processPaymentWebhook). */
  async getStatus(providerRef: string): Promise<PaymentStatus> {
    return sessionPaymentStatus(await sessionStatus(providerRef));
  },
};
