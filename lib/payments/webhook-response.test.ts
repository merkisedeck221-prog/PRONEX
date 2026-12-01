import { describe, expect, it } from "vitest";
import { webhookReply } from "./webhook-response";

describe("réponse du webhook de paiement (audit financier)", () => {
  it("paiement appliqué ou déjà traité : 200", () => {
    expect(webhookReply({ ok: true, status: "succeeded", already_processed: false })).toEqual({
      status: 200,
      body: { ok: true, status: "succeeded", alreadyProcessed: false },
    });
    expect(webhookReply({ ok: true, status: "succeeded", already_processed: true }).body).toMatchObject({ alreadyProcessed: true });
  });
  it("notification rejouée : 200 sans nouveau traitement", () => {
    expect(webhookReply({ ok: true, duplicate: true, already_processed: true, code: "DUPLICATE_EVENT" })).toEqual({
      status: 200,
      body: { ok: true, duplicate: true, alreadyProcessed: true },
    });
  });
  it("montant, devise ou paiement tardif : 202, aucun crédit, à vérifier", () => {
    for (const code of ["AMOUNT_MISMATCH", "CURRENCY_MISMATCH", "LATE_SUCCESS_REVIEW"]) {
      expect(webhookReply({ ok: false, review: true, code })).toEqual({ status: 202, body: { ok: false, review: true, code } });
    }
  });
  it("recharge inconnue 404, notification incomplète 400, autre refus 422", () => {
    expect(webhookReply({ ok: false, code: "UNKNOWN_TOPUP" }).status).toBe(404);
    expect(webhookReply({ ok: false, code: "INVALID_INPUT" }).status).toBe(400);
    expect(webhookReply({ ok: false, code: "NOT_FOUND" }).status).toBe(422);
  });
});
