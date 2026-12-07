import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeBeninPhone, normalizeMobileMoneyPhone } from "./mobile-money";
import type { MobileMoneyNetwork } from "./types";
import { decimalToXof, paymentStatus, signSaspayPayload, unwrapSaspay, verifySaspaySignature, xofToDecimal } from "./saspay-api";
import { SaspayApiError, saspayErrorMessage, saspayProvider } from "./saspay";
import { PAYMENT_PROVIDER_NAMES, PaymentConfigError, WebhookIgnoredError, WebhookVerificationError } from "./types";

const SECRET = "whsec_" + "a".repeat(40);
const NOW = 1_800_000_000;
const PAY = "9c3f2a10-4b7e-4f1a-9d2e-9b6a7c1e4a02";
const TOPUP = "11111111-1111-4111-8111-111111111111";

describe("moyens de paiement : SasPay uniquement (plus de FedaPay / KkiaPay)", () => {
  it("fournisseurs connus", () => {
    expect(PAYMENT_PROVIDER_NAMES).toEqual(["mock", "saspay"]);
  });
});

describe("signature des webhooks SasPay (HMAC SHA-256 de `${timestamp}.${corps brut}`)", () => {
  const body = JSON.stringify({ event: "transaction.success", data: { id: PAY } });

  it("valide sur le corps brut", () => {
    const signature = signSaspayPayload(SECRET, NOW, body);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: true });
  });

  it("refus : absente, mal formée, > 300 s, corps / horodatage / secret modifiés, corps re-sérialisé", () => {
    const signature = signSaspayPayload(SECRET, NOW, body);
    expect(verifySaspaySignature(SECRET, { signature: null, timestamp: String(NOW) }, body, NOW).ok).toBe(false);
    expect(verifySaspaySignature(SECRET, { signature: "sha256=" + signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body, NOW + 301)).toEqual({ ok: false, reason: "expired" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, body.replace(PAY, "autre"), NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW + 1) }, body, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifySaspaySignature("x".repeat(40), { signature, timestamp: String(NOW) }, body, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifySaspaySignature(SECRET, { signature, timestamp: String(NOW) }, JSON.stringify(JSON.parse(body), null, 1), NOW).ok).toBe(false);
  });
});

describe("règles pures", () => {
  it("montants en chaînes décimales, jamais de flottant", () => {
    expect(xofToDecimal(2000)).toBe("2000.00");
    expect(() => xofToDecimal(0)).toThrow();
    expect(() => xofToDecimal(12.5)).toThrow();
    expect(decimalToXof("2000.00")).toBe(2000);
    expect(decimalToXof("2000.50")).toBeNull();
    expect(decimalToXof("abc")).toBeNull();
  });

  it("numéros béninois (10 chiffres, 01…) normalisés en +229", () => {
    expect(normalizeBeninPhone("01 97 50 50 50")).toBe("+2290197505050");
    expect(normalizeBeninPhone("0197505050")).toBe("+2290197505050");
    expect(normalizeBeninPhone("2290197505050")).toBe("+2290197505050");
    expect(normalizeBeninPhone("+229 01-97-50-50-50")).toBe("+2290197505050");
    expect(normalizeBeninPhone("97505050")).toBeNull(); // ancienne numérotation à 8 chiffres
    expect(normalizeBeninPhone("+2250197505050")).toBeNull(); // autre pays
    expect(normalizeBeninPhone("01975050")).toBeNull();
    expect(normalizeBeninPhone("abc")).toBeNull();
  });

  it("numéros des pays XOF : écriture locale ou internationale, mauvaise longueur ou mauvais pays refusés", () => {
    expect(normalizeMobileMoneyPhone("SN", "77 123 45 67")).toBe("+221771234567");
    expect(normalizeMobileMoneyPhone("SN", "221771234567")).toBe("+221771234567");
    expect(normalizeMobileMoneyPhone("SN", "+221 77 123 45 6")).toBeNull();
    expect(normalizeMobileMoneyPhone("CI", "07 07 12 34 56")).toBe("+2250707123456");
    expect(normalizeMobileMoneyPhone("CI", "7071234")).toBeNull();
    expect(normalizeMobileMoneyPhone("TG", "+228 90 12 34 56")).toBe("+22890123456");
    expect(normalizeMobileMoneyPhone("BF", "70 12 34 56")).toBe("+22670123456");
    expect(normalizeMobileMoneyPhone("ML", "+223 76 12 34 56")).toBe("+22376123456");
    expect(normalizeMobileMoneyPhone("NE", "96 12 34 56")).toBe("+22796123456");
    expect(normalizeMobileMoneyPhone("NE", "+229 96 12 34 56")).toBeNull();
  });

  it("statut : seul SUCCESS est un paiement réussi", () => {
    expect(paymentStatus("SUCCESS")).toBe("succeeded");
    expect(paymentStatus("FAILED")).toBe("failed");
    expect(paymentStatus("CANCELLED")).toBe("failed");
    expect(paymentStatus("PENDING")).toBe("pending");
    expect(paymentStatus("INITIATED")).toBe("pending");
  });

  it("enveloppe { success, data } ou objet direct", () => {
    expect(unwrapSaspay({ success: true, data: { id: "x" }, code: 200 })).toEqual({ id: "x" });
    expect(unwrapSaspay({ success: false, data: { id: "x" } })).toBeNull();
    expect(unwrapSaspay({ id: "x" })).toEqual({ id: "x" });
  });

  it("erreurs SasPay → messages français, sans détail technique", () => {
    expect(saspayErrorMessage(new SaspayApiError(429, "", "x"))).toMatch(/Patientez/);
    expect(saspayErrorMessage(new SaspayApiError(422, "invalid_method", "x"))).toMatch(/autre réseau/);
    expect(saspayErrorMessage(new SaspayApiError(422, "x", "x"))).toMatch(/numéro/);
    expect(saspayErrorMessage(new SaspayApiError(401, "", "x"))).toMatch(/indisponible/);
    expect(saspayErrorMessage(new Error("réseau"))).toMatch(/Aucun montant/);
  });
});

describe("fournisseur SasPay mobile money (API simulée, aucun appel réel)", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let routes: Record<string, { status?: number; body: unknown }>;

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
        return new Response(JSON.stringify(routes[key].body), { status: routes[key].status ?? 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const input = (mobileMoney?: { network: MobileMoneyNetwork; phone: string; otp?: string }) => ({
    topupId: TOPUP,
    amountXof: 2000,
    user: { id: "u1", email: "client@example.com", displayName: "Awa Sossou", phone: null },
    returnUrl: `/recharger/resultat?topup=${TOPUP}`,
    description: "Pack Starter PRONEX IA",
    mobileMoney,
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

  it("softpay : réseau du Bénin, numéro normalisé, montant en base, frais ADD_ON, Idempotency-Key = recharge", async () => {
    routes["/payments/softpay/"] = { status: 201, body: { success: true, data: { id: PAY, status: "PENDING", checkout_url: "" }, code: 201 } };
    const result = await saspayProvider.createCheckout(input({ network: "mtn_bj", phone: "01 97 50 50 50" }));
    expect(result).toEqual({ providerRef: PAY, redirectUrl: `https://pronex.vercel.app/recharger/resultat?topup=${TOPUP}` });
    expect(calls[0].url).toBe("https://sandbox-api.saspay.me/api/v1/payments/softpay/");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk_test_abcdefghij1234");
    expect(headers["Idempotency-Key"]).toBe(TOPUP);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      amount: "2000.00",
      currency: "XOF",
      country: "BJ",
      network: "mtn_bj",
      description: "Pack Starter PRONEX IA",
      customer: { email: "client@example.com", first_name: "Awa", last_name: "Sossou", phone: "+2290197505050" },
      fee_charge_mode: "ADD_ON",
      metadata: { topup_id: TOPUP },
    });
  });

  it("checkout_url non vide : le client est redirigé vers la page de l'opérateur", async () => {
    routes["/payments/softpay/"] = { body: { id: PAY, status: "PENDING", checkout_url: "https://pay.operateur.example/abc" } };
    const result = await saspayProvider.createCheckout(input({ network: "moov_bj", phone: "0161000000" }));
    expect(result.redirectUrl).toBe("https://pay.operateur.example/abc");
  });

  it("pas de carte ni de réseau inconnu, numéro invalide refusé : aucun appel à SasPay", async () => {
    await expect(saspayProvider.createCheckout(input())).rejects.toBeInstanceOf(PaymentConfigError);
    await expect(saspayProvider.createCheckout(input({ network: "card" as never, phone: "0197505050" }))).rejects.toBeInstanceOf(PaymentConfigError);
    await expect(saspayProvider.createCheckout(input({ network: "mtn_bj", phone: "97505050" }))).rejects.toBeInstanceOf(PaymentConfigError);
    expect(calls).toHaveLength(0);
  });

  it("autres pays XOF : pays déduit du réseau, numéro au format du pays, même montant en XOF", async () => {
    const cases: [MobileMoneyNetwork, string, string, string][] = [
      ["wave_sn", "77 123 45 67", "SN", "+221771234567"],
      ["mtn_ci", "+225 05 12 34 56 78", "CI", "+2250512345678"],
      ["togocel", "90 12 34 56", "TG", "+22890123456"],
      ["moov_bf", "0022670123456", "BF", "+22670123456"],
      ["orange_ml", "76123456", "ML", "+22376123456"],
      ["airtel_ne", "96123456", "NE", "+22796123456"],
    ];
    for (const [network, phone, country, normalized] of cases) {
      calls.length = 0;
      routes["/payments/softpay/"] = { body: { id: PAY, status: "PENDING", checkout_url: "" } };
      await saspayProvider.createCheckout(input({ network, phone }));
      const body = JSON.parse(String(calls[0].init.body));
      expect(body).toMatchObject({ amount: "2000.00", currency: "XOF", country, network, customer: { phone: normalized } });
      expect(body).not.toHaveProperty("otp");
    }
  });

  it("numéro d'un autre pays que le réseau : refusé sans appel", async () => {
    await expect(saspayProvider.createCheckout(input({ network: "wave_sn", phone: "+2290197505050" }))).rejects.toBeInstanceOf(PaymentConfigError);
    await expect(saspayProvider.createCheckout(input({ network: "mtn_bj", phone: "+221771234567" }))).rejects.toBeInstanceOf(PaymentConfigError);
    expect(calls).toHaveLength(0);
  });

  it("Orange Money CI / BF : code de paiement préalable exigé et transmis (champ otp)", async () => {
    await expect(saspayProvider.createCheckout(input({ network: "orange_ci", phone: "0707123456" }))).rejects.toBeInstanceOf(PaymentConfigError);
    expect(calls).toHaveLength(0);
    routes["/payments/softpay/"] = { body: { id: PAY, status: "PENDING", checkout_url: "" } };
    await saspayProvider.createCheckout(input({ network: "orange_ci", phone: "0707123456", otp: "482913" }));
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ country: "CI", network: "orange_ci", otp: "482913" });
  });

  it("erreur 422 de SasPay remontée en SaspayApiError (message français côté action)", async () => {
    routes["/payments/softpay/"] = { status: 422, body: { success: false, error: { code: "invalid_method", message: "x" }, code: 422 } };
    const error = await saspayProvider.createCheckout(input({ network: "celtiis_bj", phone: "0140000000" })).catch((e) => e);
    expect(error).toBeInstanceOf(SaspayApiError);
    expect(error).toMatchObject({ status: 422, code: "invalid_method" });
    expect(String(error.message)).not.toContain("sk_test");
  });

  it("webhook réussi : paiement relu par /verify/ (SUCCESS), montant demandé sans les frais", async () => {
    routes[`/payments/${PAY}/verify/`] = { body: { success: true, data: { id: PAY, status: "SUCCESS", requested_amount: "2000.00", net_amount: "2000.00", currency: "XOF" } } };
    const result = await saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY, amount: "999999.00" }));
    expect(result).toEqual({ providerRef: PAY, status: "succeeded", eventId: `transaction.success:${PAY}`, amountXof: 2000, currency: "XOF" });
    expect(await saspayProvider.getStatus!(PAY)).toBe("succeeded");
  });

  it("le montant du webhook n'est jamais cru : seul celui relu chez SasPay compte", async () => {
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "SUCCESS", requested_amount: "100.00", currency: "XOF" } };
    const result = await saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY, amount: "2000.00" }));
    expect(result.amountXof).toBe(100); // apply_payment refusera (montant ≠ prix de l'offre)
  });

  it("« succès » annoncé mais paiement encore en attente chez SasPay : rien n'est appliqué", async () => {
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "PENDING", requested_amount: "2000.00", currency: "XOF" } };
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY }))).rejects.toBeInstanceOf(WebhookIgnoredError);
    expect(await saspayProvider.getStatus!(PAY)).toBe("pending");
  });

  it("échec confirmé par /verify/ : la recharge passe en échec (aucun crédit)", async () => {
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "FAILED", requested_amount: "2000.00", currency: "XOF" } };
    const result = await saspayProvider.handleWebhook(signedRequest("transaction.failed", { id: PAY }));
    expect(result).toMatchObject({ providerRef: PAY, status: "failed", eventId: `transaction.failed:${PAY}` });
  });

  it("relecture active (/verify/) : SUCCESS → même événement que le webhook ; en attente → rien", async () => {
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "SUCCESS", requested_amount: "2000.00", currency: "XOF" } };
    expect(await saspayProvider.checkPayment!(PAY)).toEqual({
      providerRef: PAY,
      status: "succeeded",
      eventId: `transaction.success:${PAY}`,
      amountXof: 2000,
      currency: "XOF",
    });
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "PENDING", requested_amount: "2000.00", currency: "XOF" } };
    expect(await saspayProvider.checkPayment!(PAY)).toBeNull();
    routes[`/payments/${PAY}/verify/`] = { body: { id: PAY, status: "FAILED", requested_amount: "2000.00", currency: "XOF" } };
    expect(await saspayProvider.checkPayment!(PAY)).toMatchObject({ status: "failed", eventId: `transaction.failed:${PAY}` });
  });

  it("requête de contrôle sans signature (création du webhook) : 200 ignorée, rien traité", async () => {
    const ping = new Request("https://pronex.vercel.app/api/payments/webhook/saspay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "transaction.success", data: { id: PAY } }),
    });
    await expect(saspayProvider.handleWebhook(ping)).rejects.toBeInstanceOf(WebhookIgnoredError);
    expect(calls).toHaveLength(0);
  });

  it("test de création du webhook signé avec un AUTRE secret : 200 ignoré, rien traité", async () => {
    await expect(saspayProvider.handleWebhook(signedRequest("webhook.test", { id: PAY }, undefined, "autre-secret-".repeat(4)))).rejects.toBeInstanceOf(
      WebhookIgnoredError,
    );
    expect(calls).toHaveLength(0);
  });

  it("événement de paiement annoncé dans le corps mais en-tête trompeur : la signature reste exigée", async () => {
    const body = JSON.stringify({ event: "transaction.success", data: { id: PAY } });
    const ts = Math.floor(Date.now() / 1000);
    const forged = new Request("https://pronex.vercel.app/api/payments/webhook/saspay", {
      method: "POST",
      headers: { "x-webhook-event": "webhook.test", "x-webhook-timestamp": String(ts), "x-webhook-signature": signSaspayPayload("faux".repeat(10), ts, body) },
      body,
    });
    await expect(saspayProvider.handleWebhook(forged)).rejects.toBeInstanceOf(WebhookVerificationError);
    expect(calls).toHaveLength(0);
  });

  it("signature fausse ou expirée : refus (401), aucun appel à SasPay", async () => {
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY }, undefined, "faux".repeat(10)))).rejects.toBeInstanceOf(
      WebhookVerificationError,
    );
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY }, Math.floor(Date.now() / 1000) - 600))).rejects.toBeInstanceOf(
      WebhookVerificationError,
    );
    expect(calls).toHaveLength(0);
  });

  it("autres événements (création, test, retraits) : ignorés sans appel", async () => {
    for (const event of ["transaction.created", "transaction.cancelled", "webhook.test", "settlement.success", "wallet_transfer.completed"]) {
      await expect(saspayProvider.handleWebhook(signedRequest(event, { id: PAY }))).rejects.toBeInstanceOf(WebhookIgnoredError);
    }
    expect(calls).toHaveLength(0);
  });

  it("configuration absente : erreur de configuration, jamais d'appel sans clé", async () => {
    vi.stubEnv("SASPAY_API_KEY", "");
    await expect(saspayProvider.createCheckout(input({ network: "mtn_bj", phone: "0197505050" }))).rejects.toBeInstanceOf(PaymentConfigError);
    vi.stubEnv("SASPAY_API_KEY", "sk_test_abcdefghij1234");
    vi.stubEnv("SASPAY_WEBHOOK_SECRET", "");
    await expect(saspayProvider.handleWebhook(signedRequest("transaction.success", { id: PAY }))).rejects.toBeInstanceOf(PaymentConfigError);
    expect(calls).toHaveLength(0);
  });

  it("URL live explicite : paiement réel (pas de bandeau « test »)", () => {
    expect(saspayProvider.isTest).toBe(true);
    vi.stubEnv("SASPAY_API_URL", "https://api.saspay.me/api/v1");
    expect(saspayProvider.isTest).toBe(false);
  });
});
