import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decimalToXof,
  sessionPaymentStatus,
  signSaspayPayload,
  unwrapSaspay,
  verifySaspaySignature,
  xofToDecimal,
} from "./saspay-api";
import { saspayProvider } from "./saspay";
import { PaymentConfigError, WebhookIgnoredError, WebhookVerificationError } from "./types";

const SECRET = "whsec_" + "a".repeat(40);
const NOW = 1_800_000_000;
const TX = "9c3f2a10-4b7e-4f1a-9d2e-9b6a7c1e4a02";
const SESSION = "c9a17e2c-4b1a-4f0e-9c3d-2a1b3c4d5e6f";

describe("signature des webhooks SasPay (doc : HMAC SHA-256 de `${timestamp}.${corps brut}`)", () => {
  const body = JSON.stringify({ event: "transaction.success", data: { id: TX } });

  it("valide sur le corps brut", () => {
    const signature = signSaspayPayload(SECRET, NOW, body);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: true });
  });

  it("refus : absente, mal formée, trop ancienne (> 5 min), corps / horodatage / secret modifiés", () => {
    const signature = signSaspayPayload(SECRET, NOW, body);
    expect(verifySaspaySignature(SECRET, { signature: null, timestamp: String(NOW) }, body, NOW).ok).toBe(false);
    expect(verifySaspaySignature(SECRET, { signature: "sha256=" + signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body, NOW + 301)).toEqual({ ok: false, reason: "expired" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body.replace(TX, "autre"), NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW + 1) }, body, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifySaspaySignature("x".repeat(40), { signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: false, reason: "invalid" });
    // Re-sérialisation (espaces) : la signature ne correspond plus.
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, JSON.stringify(JSON.parse(body), null, 1), NOW).ok).toBe(false);
  });
});

describe("montants : chaînes décimales, jamais de flottant", () => {
  it("XOF entiers ↔ « 2000.00 »", () => {
    expect(xofToDecimal(2000)).toBe("2000.00");
    expect(() => xofToDecimal(0)).toThrow();
    expect(() => xofToDecimal(12.5)).toThrow();
    expect(decimalToXof("2000.00")).toBe(2000);
    expect(decimalToXof("2000")).toBe(2000);
    expect(decimalToXof(3500)).toBe(3500);
    expect(decimalToXof("2000.50")).toBeNull();
    expect(decimalToXof("-5")).toBeNull();
    expect(decimalToXof("abc")).toBeNull();
    expect(decimalToXof(undefined)).toBeNull();
  });

  it("enveloppe { success, data } ou objet direct", () => {
    expect(unwrapSaspay({ success: true, data: { id: "x" }, code: 200 })).toEqual({ id: "x" });
    expect(unwrapSaspay({ success: false, data: { id: "x" } })).toBeNull();
    expect(unwrapSaspay({ id: "x" })).toEqual({ id: "x" });
  });

  it("statut de session : seul PAID + SUCCESS est un paiement réussi", () => {
    expect(sessionPaymentStatus({ id: SESSION, status: "PAID", transaction_status: "SUCCESS" })).toBe("succeeded");
    expect(sessionPaymentStatus({ id: SESSION, status: "PAID", transaction_status: "PENDING" })).toBe("pending");
    expect(sessionPaymentStatus({ id: SESSION, status: "PENDING" })).toBe("pending");
    expect(sessionPaymentStatus({ id: SESSION, status: "EXPIRED" })).toBe("failed");
  });
});

describe("fournisseur SasPay (API simulée, aucun appel réel)", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let routes: Record<string, unknown>;

  beforeEach(() => {
    vi.stubEnv("SASPAY_API_KEY", "sk_test_abcdefghij1234");
    vi.stubEnv("SASPAY_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("SASPAY_API_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://pronex.vercel.app");
    calls.length = 0;
    routes = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const key = Object.keys(routes).find((k) => url.includes(k));
        if (!key) return new Response(JSON.stringify({ success: false, error: { code: "not_found" } }), { status: 404 });
        return new Response(JSON.stringify(routes[key]), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function signedRequest(event: string, data: Record<string, unknown>, timestamp = Math.floor(Date.now() / 1000), secret = SECRET) {
    const body = JSON.stringify({ event, data });
    return new Request("https://pronex.vercel.app/api/payments/webhook/saspay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-timestamp": String(timestamp),
        "x-webhook-signature": signSaspayPayload(secret, timestamp, body),
        "x-webhook-event": event,
      },
      body,
    });
  }

  it("création de la session : montant en base, XOF, frais à la charge du client, URL de retour absolue, sandbox par défaut", async () => {
    routes["/checkout-sessions/"] = { id: SESSION, checkout_url: "https://sandbox-checkout.saspay.me/checkout/abc", status: "PENDING" };
    const result = await saspayProvider.createCheckout({
      topupId: "11111111-1111-4111-8111-111111111111",
      amountXof: 2000,
      user: { id: "u1", email: "client@example.com", displayName: "Awa", phone: null },
      returnUrl: "/recharger/resultat?topup=11111111-1111-4111-8111-111111111111",
      description: "Pack Starter PRONEX IA",
    });
    expect(result).toEqual({ providerRef: SESSION, redirectUrl: "https://sandbox-checkout.saspay.me/checkout/abc" });
    expect(calls[0].url).toBe("https://sandbox-api.saspay.me/api/v1/checkout-sessions/");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_abcdefghij1234");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      amount: "2000.00",
      currency: "XOF",
      fee_charge_mode: "ADD_ON",
      return_url: "https://pronex.vercel.app/recharger/resultat?topup=11111111-1111-4111-8111-111111111111",
      metadata: { topup_id: "11111111-1111-4111-8111-111111111111" },
    });
    expect(saspayProvider.isTest).toBe(true);
  });

  it("webhook réussi : transaction relue chez SasPay, session retrouvée, prix demandé (sans les frais)", async () => {
    routes[`/payments/${TX}/verify/`] = { success: true, data: { id: TX, status: "SUCCESS", requested_amount: "2000.00", net_amount: "2000.00", currency: "XOF" } };
    routes["/checkout-sessions/?"] = { success: true, data: { results: [{ id: "autre", transaction: "x" }, { id: SESSION, transaction: TX }] } };
    const result = await saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX, amount: "999999.00" }));
    expect(result).toEqual({ providerRef: SESSION, status: "succeeded", eventId: `transaction.success:${TX}`, amountXof: 2000, currency: "XOF" });
  });

  it("le montant du webhook n'est jamais cru : seul celui relu chez SasPay compte", async () => {
    routes[`/payments/${TX}/verify/`] = { id: TX, status: "SUCCESS", requested_amount: "100.00", currency: "XOF" };
    routes["/checkout-sessions/?"] = { results: [{ id: SESSION, transaction: TX }] };
    const result = await saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX, amount: "2000.00" }));
    expect(result.amountXof).toBe(100); // apply_payment refusera (montant ≠ prix de l'offre)
  });

  it("signature fausse ou expirée : refus (401), aucun appel à SasPay", async () => {
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX }, undefined, "faux".repeat(10)))).rejects.toBeInstanceOf(
      WebhookVerificationError,
    );
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX }, Math.floor(Date.now() / 1000) - 600))).rejects.toBeInstanceOf(
      WebhookVerificationError,
    );
    expect(calls).toHaveLength(0);
  });

  it("échec, création, test : ignorés (le client peut réessayer, rien n'est appliqué)", async () => {
    for (const event of ["transaction.failed", "transaction.created", "transaction.cancelled", "webhook.test", "settlement.success"]) {
      await expect(saspayProvider.handleWebhook(signedRequest(event, { id: TX }))).rejects.toBeInstanceOf(WebhookIgnoredError);
    }
    expect(calls).toHaveLength(0);
  });

  it("« succès » annoncé mais transaction non réussie chez SasPay : ignoré", async () => {
    routes[`/payments/${TX}/verify/`] = { id: TX, status: "PENDING", requested_amount: "2000.00", currency: "XOF" };
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX }))).rejects.toBeInstanceOf(WebhookIgnoredError);
  });

  it("transaction étrangère à PRONEX (pas de session) : ignorée", async () => {
    routes[`/payments/${TX}/verify/`] = { id: TX, status: "SUCCESS", requested_amount: "2000.00", currency: "XOF" };
    routes["/checkout-sessions/?"] = { results: [] };
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX }))).rejects.toBeInstanceOf(WebhookIgnoredError);
  });

  it("revérification avant crédit : statut de la session", async () => {
    routes[`/checkout-sessions/${SESSION}/status/`] = { id: SESSION, status: "PAID", transaction_id: TX, transaction_status: "SUCCESS" };
    expect(await saspayProvider.getStatus!(SESSION)).toBe("succeeded");
    routes[`/checkout-sessions/${SESSION}/status/`] = { id: SESSION, status: "PENDING" };
    expect(await saspayProvider.getStatus!(SESSION)).toBe("pending");
  });

  it("configuration absente : erreur de configuration (jamais d'appel sans clé)", async () => {
    vi.stubEnv("SASPAY_API_KEY", "");
    await expect(
      saspayProvider.createCheckout({ topupId: "t", amountXof: 2000, user: { id: "u", email: null, displayName: "A", phone: null }, returnUrl: "/", description: "x" }),
    ).rejects.toBeInstanceOf(PaymentConfigError);
    vi.stubEnv("SASPAY_API_KEY", "sk_test_abcdefghij1234");
    vi.stubEnv("SASPAY_WEBHOOK_SECRET", "");
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: TX }))).rejects.toBeInstanceOf(PaymentConfigError);
    expect(calls).toHaveLength(0);
  });

  it("URL live explicite : paiement réel (pas de bandeau « test »)", () => {
    vi.stubEnv("SASPAY_API_URL", "https://api.saspay.me/api/v1");
    expect(saspayProvider.isTest).toBe(false);
  });
});
