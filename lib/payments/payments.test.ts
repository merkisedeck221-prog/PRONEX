import { describe, expect, it } from "vitest";
import { deriveMockSecret, signMockPayload, verifyMockSignature } from "./mock-signature";
import { canUseMockPayment, canUseTestProvider, isProductionDeployment, isProviderAllowed } from "./registry";
import { startTopupSchema, topupErrorMessage } from "./schemas";

const SECRET = "s".repeat(40);
const BODY = JSON.stringify({ providerRef: "mock_00000000-0000-4000-8000-000000000000", status: "succeeded" });
const NOW = 1_800_000_000;

describe("signature du paiement simulé", () => {
  it("valide", () => {
    const signature = signMockPayload(SECRET, NOW, BODY);
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyMockSignature(SECRET, { signature, timestamp: String(NOW) }, BODY, NOW)).toEqual({ ok: true });
  });

  it("absente", () => {
    expect(verifyMockSignature(SECRET, { signature: null, timestamp: String(NOW) }, BODY, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(verifyMockSignature(SECRET, { signature: signMockPayload(SECRET, NOW, BODY), timestamp: null }, BODY, NOW)).toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("invalide : mauvais secret, corps modifié, horodatage modifié", () => {
    const signature = signMockPayload(SECRET, NOW, BODY);
    expect(verifyMockSignature("x".repeat(40), { signature, timestamp: String(NOW) }, BODY, NOW)).toEqual({ ok: false, reason: "invalid" });
    const tampered = BODY.replace("succeeded", "failed");
    expect(verifyMockSignature(SECRET, { signature, timestamp: String(NOW) }, tampered, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyMockSignature(SECRET, { signature, timestamp: String(NOW + 1) }, BODY, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("mal formée ou expirée", () => {
    expect(verifyMockSignature(SECRET, { signature: "abc", timestamp: String(NOW) }, BODY, NOW)).toEqual({ ok: false, reason: "malformed" });
    const old = NOW - 3600;
    expect(verifyMockSignature(SECRET, { signature: signMockPayload(SECRET, old, BODY), timestamp: String(old) }, BODY, NOW)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("secret : PAYMENT_MOCK_SECRET, sinon dérivé de CRON_SECRET (différent de lui), sinon erreur", () => {
    expect(deriveMockSecret({ paymentMockSecret: SECRET, cronSecret: "c".repeat(40) })).toBe(SECRET);
    const derived = deriveMockSecret({ cronSecret: "c".repeat(40) });
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toBe("c".repeat(40));
    expect(() => deriveMockSecret({})).toThrow(/PAYMENT_MOCK_SECRET/);
  });
});

describe("choix du fournisseur (RG-F6-3)", () => {
  it("mock configuré : autorisé partout", () => {
    expect(isProviderAllowed("mock", { configured: "mock", production: true })).toBe(true);
  });

  it("vrai fournisseur configuré : mock refusé en production, autorisé ailleurs", () => {
    expect(isProviderAllowed("mock", { configured: "saspay", production: true })).toBe(false);
    expect(isProviderAllowed("mock", { configured: "saspay", production: false })).toBe(true);
    expect(isProviderAllowed("saspay", { configured: "mock", production: false })).toBe(false);
  });

  it("production = VERCEL_ENV production uniquement", () => {
    expect(isProductionDeployment({ VERCEL_ENV: "production" })).toBe(true);
    expect(isProductionDeployment({ VERCEL_ENV: "preview" })).toBe(false);
    expect(isProductionDeployment({})).toBe(false);
  });
});

describe("paiement simulé réservé aux administrateurs en production (audit C1)", () => {
  const base = { allowed: true, production: true, mockPublic: false };
  it("production : utilisateur refusé, administrateur autorisé", () => {
    expect(canUseMockPayment({ ...base, role: "user" })).toBe(false);
    expect(canUseMockPayment({ ...base, role: null })).toBe(false);
    expect(canUseMockPayment({ ...base, role: "admin" })).toBe(true);
  });
  it("hors production : tout le monde (essais)", () => {
    expect(canUseMockPayment({ ...base, production: false, role: "user" })).toBe(true);
  });
  it("ouverture explicite PAYMENT_MOCK_PUBLIC=true", () => {
    expect(canUseMockPayment({ ...base, mockPublic: true, role: "user" })).toBe(true);
  });
  it("mock refusé par la règle du fournisseur : refusé même à un administrateur", () => {
    expect(canUseMockPayment({ ...base, allowed: false, role: "admin" })).toBe(false);
  });
});

describe("entrée de la recharge", () => {
  it("ne garde que le pack : montant, crédits, bonus et code promo envoyés par le navigateur ignorés", () => {
    expect(startTopupSchema.parse({ packId: "2", amountXof: 1, credits: 9999, bonus_credits: 50, promoCode: "BIENVENUE" })).toEqual({ packId: 2 });
    expect(startTopupSchema.safeParse({ packId: "-1" }).success).toBe(false);
    expect(startTopupSchema.safeParse({ packId: "abc" }).success).toBe(false);
  });

  it("messages", () => {
    expect(topupErrorMessage("MAINTENANCE")).toMatch(/maintenance/);
    expect(topupErrorMessage("PROMO_DISABLED")).toMatch(/plus proposés/);
    expect(topupErrorMessage("XYZ")).toMatch(/Aucun montant/);
  });
});

describe("notification du paiement simulé (montant, devise, identifiant)", () => {
  it("le corps doit porter l'identifiant de notification, le montant et la devise", async () => {
    const { mockWebhookBodySchema } = await import("./mock");
    const ref = "mock_00000000-0000-4000-8000-000000000000";
    expect(mockWebhookBodySchema.safeParse({ providerRef: ref, status: "succeeded" }).success).toBe(false);
    expect(
      mockWebhookBodySchema.safeParse({ providerRef: ref, status: "succeeded", eventId: "e1", amountXof: 5000, currency: "XOF" }).success,
    ).toBe(true);
    expect(
      mockWebhookBodySchema.safeParse({ providerRef: ref, status: "succeeded", eventId: "e1", amountXof: 49.5, currency: "XOF" }).success,
    ).toBe(false);
    expect(
      mockWebhookBodySchema.safeParse({ providerRef: ref, status: "succeeded", eventId: "e1", amountXof: 5000, currency: "xof" }).success,
    ).toBe(false);
  });
});

describe("fournisseur en mode test (SasPay sandbox)", () => {
  it("production : administrateurs seulement ; hors production ou fournisseur réel : tous", () => {
    expect(canUseTestProvider({ isTest: true, production: true, role: "user" })).toBe(false);
    expect(canUseTestProvider({ isTest: true, production: true, role: "admin" })).toBe(true);
    expect(canUseTestProvider({ isTest: true, production: false, role: "user" })).toBe(true);
    expect(canUseTestProvider({ isTest: false, production: true, role: "user" })).toBe(true);
  });
});
