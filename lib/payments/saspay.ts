import "server-only";

import { getServerEnvKeys } from "@/lib/env";
import {
  SASPAY_EVENT_HEADER,
  SASPAY_LIVE_URL,
  SASPAY_SIGNATURE_HEADER,
  SASPAY_TIMESTAMP_HEADER,
  decimalToXof,
  paymentStatus,
  paymentVerifySchema,
  softpayResponseSchema,
  unwrapSaspay,
  verifySaspaySignature,
  webhookEnvelopeSchema,
  xofToDecimal,
} from "./saspay-api";
import { normalizeMobileMoneyPhone, normalizePaymentCode } from "./mobile-money";
import {
  MOBILE_MONEY_NETWORKS,
  MOBILE_MONEY_NETWORK_INFO,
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
 * SasPay — SEUL moyen de paiement réel de PRONEX, en MOBILE MONEY uniquement
 * (décision du porteur, 07/12/2026 ; règles : AGENTS.md et skill saspay-integration).
 * - Paiement direct « softpay » sur MTN MoMo, Moov Money ou Celtiis Cash (Bénin) :
 *   aucune page multi-moyens, donc aucune carte bancaire.
 * - Idempotency-Key = identifiant de la recharge : un nouvel essai réseau ne pousse
 *   jamais une seconde demande sur le téléphone du client.
 * - Frais payés par le CLIENT : fee_charge_mode = ADD_ON (décision du 01/12/2026).
 * - Le pack n'est activé QUE si GET /payments/{id}/verify/ renvoie SUCCESS, après un
 *   webhook dont l'âge (≤ 300 s) et la signature (corps brut) sont valides, puis par
 *   apply_payment (anti-rejeu, montant et devise comparés au prix en base).
 * Documentation : https://docs.saspay.me (spécification OpenAPI faisant foi).
 */

type SaspayConfig = { apiKey: string; webhookSecret: string | null; baseUrl: string };

function config(): SaspayConfig {
  const env = getServerEnvKeys(["SASPAY_API_KEY", "SASPAY_WEBHOOK_SECRET", "SASPAY_API_URL"]);
  if (!env.SASPAY_API_KEY) throw new PaymentConfigError("SASPAY_API_KEY manquante : paiement SasPay indisponible.");
  return { apiKey: env.SASPAY_API_KEY, webhookSecret: env.SASPAY_WEBHOOK_SECRET ?? null, baseUrl: env.SASPAY_API_URL };
}

const TIMEOUT_MS = 20_000;

/** Erreur d'appel SasPay : code HTTP et code d'erreur seulement (jamais la clé ni le corps complet). */
export class SaspayApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SaspayApiError";
  }
}

async function call(path: string, init: { method?: "GET" | "POST"; body?: unknown; idempotencyKey?: string } = {}): Promise<unknown> {
  const { apiKey, baseUrl } = config();
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    let code = "";
    try {
      const json = JSON.parse(text) as { error?: { code?: string }; code?: unknown };
      code = json.error?.code ?? (typeof json.code === "string" ? json.code : "");
    } catch {
      /* corps non JSON */
    }
    throw new SaspayApiError(response.status, code, `SasPay ${init.method ?? "GET"} ${path.split("?")[0]} : HTTP ${response.status}${code ? ` (${code})` : ""}`);
  }
  return unwrapSaspay(text ? JSON.parse(text) : null);
}

function appOrigin(): string {
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  if (!origin) throw new PaymentConfigError("NEXT_PUBLIC_APP_URL manquante : URL de retour SasPay impossible.");
  return origin.replace(/\/$/, "");
}

/** Message français pour une erreur SasPay à la création du paiement (codes HTTP de la documentation). */
export function saspayErrorMessage(error: unknown): string {
  if (!(error instanceof SaspayApiError)) return "Le paiement mobile money n'a pas pu être lancé. Aucun montant n'a été débité. Réessayez.";
  if (error.status === 429) return "Trop de demandes de paiement en ce moment. Patientez une minute puis réessayez.";
  if (error.status === 422 && (error.code === "invalid_method" || error.code === "no_route_available")) {
    return "Ce réseau mobile money n'est pas encore disponible. Choisissez un autre réseau. Aucun montant n'a été débité.";
  }
  if (error.status === 422 && error.code === "prepayment_otp_missing") return "Ce réseau demande un code de paiement : générez-le sur votre téléphone puis saisissez-le.";
  if (error.status === 422 || error.status === 400) return "Paiement refusé : vérifiez votre numéro mobile money et le réseau choisi.";
  if (error.status === 409) return "Un paiement est déjà en cours pour cette commande. Validez-le sur votre téléphone.";
  // 401 / 403 : configuration (clé, compte) — jamais détaillé au client.
  return "Le paiement mobile money est momentanément indisponible. Aucun montant n'a été débité.";
}

/** Statut d'un paiement relu chez SasPay (revérifié côté passerelle). */
async function verify(paymentId: string) {
  const parsed = paymentVerifySchema.safeParse(await call(`/payments/${encodeURIComponent(paymentId)}/verify/`));
  if (!parsed.success) throw new Error("SasPay : vérification du paiement illisible");
  return parsed.data;
}

function splitName(displayName: string): { first: string; last: string } {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: "Client", last: "PRONEX" };
  if (parts.length === 1) return { first: parts[0].slice(0, 50), last: parts[0].slice(0, 50) };
  return { first: parts[0].slice(0, 50), last: parts.slice(1).join(" ").slice(0, 50) };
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
    const mm = input.mobileMoney;
    if (!mm || !(MOBILE_MONEY_NETWORKS as readonly string[]).includes(mm.network)) {
      throw new PaymentConfigError("Réseau mobile money manquant ou non accepté.");
    }
    // Pays déduit du RÉSEAU (jamais reçu du navigateur) : tous en XOF, aucun change.
    const { country, preOtp } = MOBILE_MONEY_NETWORK_INFO[mm.network];
    const phone = normalizeMobileMoneyPhone(country, mm.phone);
    if (!phone) throw new PaymentConfigError("Numéro mobile money invalide pour ce pays.");
    const otp = preOtp ? normalizePaymentCode(mm.otp ?? "") : null;
    if (preOtp && !otp) throw new PaymentConfigError("Code de paiement Orange Money manquant.");
    const name = splitName(input.user.displayName);
    const created = softpayResponseSchema.safeParse(
      await call("/payments/softpay/", {
        method: "POST",
        idempotencyKey: input.topupId, // une clé par intention (la recharge), réutilisée à chaque nouvel essai
        body: {
          amount: xofToDecimal(input.amountXof),
          currency: "XOF",
          country,
          network: mm.network,
          ...(otp ? { otp } : {}),
          description: input.description.slice(0, 200),
          customer: {
            email: input.user.email ?? `client-${input.user.id}@pronex.invalid`,
            first_name: name.first,
            last_name: name.last,
            phone,
          },
          fee_charge_mode: "ADD_ON",
          metadata: { topup_id: input.topupId },
        },
      }),
    );
    if (!created.success) throw new Error("SasPay : réponse de paiement illisible");
    const returnPath = input.returnUrl.startsWith("/") ? input.returnUrl : `/${input.returnUrl}`;
    // checkout_url non vide : le réseau se règle sur une page de l'opérateur — rediriger, sinon rien n'a lieu.
    // Vide : la demande est arrivée sur le téléphone ; la page de résultat suit la confirmation.
    const redirectUrl = created.data.checkout_url ? created.data.checkout_url : `${appOrigin()}${returnPath}`;
    return { providerRef: created.data.id, redirectUrl };
  },

  async handleWebhook(request: Request): Promise<WebhookResult> {
    const { webhookSecret } = config();
    if (!webhookSecret) throw new PaymentConfigError("SASPAY_WEBHOOK_SECRET manquant : webhooks SasPay refusés.");
    const body = await request.text(); // corps BRUT : la signature porte sur lui
    // Seuls transaction.success / transaction.failed peuvent avoir un effet : tout le reste
    // (test de création du webhook — signé avec un secret pas encore copié dans Vercel —,
    // requête de contrôle non signée, autres événements) reçoit 200 sans AUCUN traitement.
    // Un événement de paiement exige toujours une signature et un horodatage valides.
    const headerEvent = request.headers.get(SASPAY_EVENT_HEADER);
    let bodyEvent: string | null = null;
    try {
      const parsedBody = JSON.parse(body) as { event?: unknown };
      bodyEvent = typeof parsedBody.event === "string" ? parsedBody.event : null;
    } catch {
      /* corps non JSON : rejeté plus bas s'il est signé */
    }
    const isPaymentEvent = (e: string | null) => e === "transaction.success" || e === "transaction.failed";
    if (!isPaymentEvent(headerEvent) && !isPaymentEvent(bodyEvent)) {
      throw new WebhookIgnoredError(`Événement ${headerEvent ?? bodyEvent ?? "inconnu"} ignoré`);
    }
    if (!request.headers.get(SASPAY_SIGNATURE_HEADER) && !request.headers.get(SASPAY_TIMESTAMP_HEADER)) {
      throw new WebhookIgnoredError("Requête de contrôle non signée : ignorée");
    }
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
    const event = envelope.data.event;
    if (event !== "transaction.success" && event !== "transaction.failed") throw new WebhookIgnoredError(`Événement ${event} ignoré`);
    const paymentId = envelope.data.data.id;
    if (!paymentId) throw new WebhookVerificationError("Identifiant de paiement absent");

    // Le contenu du webhook n'est jamais cru : statut, montant et devise relus chez SasPay.
    const verified = await verify(paymentId);
    const status = paymentStatus(verified.status);
    if (status === "pending") throw new WebhookIgnoredError(`Paiement ${verified.status}`);
    return {
      providerRef: verified.id, // = topups.provider_ref (identifiant du paiement softpay)
      status,
      eventId: `${event}:${verified.id}`,
      // Prix demandé (= prix de l'offre) ; les frais ADD_ON sont payés en plus par le client.
      amountXof: decimalToXof(verified.requested_amount ?? verified.net_amount),
      currency: verified.currency ?? null,
    };
  },

  /**
   * Relecture active (GET /payments/{id}/verify/) : en sandbox, le statut n'avance
   * que lorsqu'on le demande ; en réel, filet de sécurité si un webhook se perd.
   * Même identifiant d'événement que le webhook : jamais appliqué deux fois.
   */
  async checkPayment(providerRef: string): Promise<WebhookResult | null> {
    const verified = await verify(providerRef);
    const status = paymentStatus(verified.status);
    if (status === "pending") return null;
    return {
      providerRef: verified.id,
      status,
      eventId: `${status === "succeeded" ? "transaction.success" : "transaction.failed"}:${verified.id}`,
      amountXof: decimalToXof(verified.requested_amount ?? verified.net_amount),
      currency: verified.currency ?? null,
    };
  },

  /** Revérification avant tout crédit (processPaymentWebhook) : SUCCESS seulement. */
  async getStatus(providerRef: string): Promise<PaymentStatus> {
    return paymentStatus((await verify(providerRef)).status);
  },
};
