import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freeTopupTermsSchema, quoteFreeTopup } from "./free-topup";

/** Mêmes cas que ceux rejoués contre `start_free_topup` sur la base de test (migration 20261210120000). */
const fixture = JSON.parse(readFileSync("tests/fixtures/free-topup-cases.json", "utf8")) as {
  terms: unknown;
  cases: { amount: number; code?: string; plan?: string; credits?: number }[];
};
const terms = freeTopupTermsSchema.parse(fixture.terms);

describe("quoteFreeTopup", () => {
  it.each(fixture.cases)("montant $amount", ({ amount, code, plan, credits }) => {
    const quote = quoteFreeTopup(amount, terms);
    if (code) expect(quote).toEqual({ ok: false, code });
    else expect(quote).toEqual({ ok: true, amountXof: amount, credits, planCode: plan });
  });

  it("refuse quand la recharge libre est désactivée", () => {
    expect(quoteFreeTopup(5000, { ...terms, enabled: false })).toEqual({ ok: false, code: "NOT_AVAILABLE" });
  });

  it("refuse un montant non entier ou négatif", () => {
    expect(quoteFreeTopup(1500.5, terms)).toEqual({ ok: false, code: "INVALID_AMOUNT" });
    expect(quoteFreeTopup(-1, terms)).toEqual({ ok: false, code: "INVALID_AMOUNT" });
  });

  it("refuse un montant qui ne donne aucun crédit", () => {
    expect(quoteFreeTopup(1000, { ...terms, xof_per_credit: 2000 })).toEqual({ ok: false, code: "AMOUNT_TOO_LOW" });
  });

  it("niveau Starter quand les prix des packs sont inconnus", () => {
    expect(quoteFreeTopup(9000, { ...terms, standard_xof: null, premium_xof: null })).toMatchObject({ planCode: "STARTER" });
  });
});
