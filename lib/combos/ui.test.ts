import { describe, expect, it } from "vitest";
import { CART_MAX, parseCart, toggleCartItem, type CartItem } from "./cart";
import { currentLegs, currentSummary, legPhase, type VersionLegRow } from "./view";

const item = (id: number): CartItem => ({ fixtureId: id, home: `H${id}`, away: `A${id}`, kickoffAt: "2026-12-12T18:00:00Z" });

describe("panier du Combiné", () => {
  it("lecture tolérante : JSON cassé, doublons, entrées invalides, maximum", () => {
    expect(parseCart(null)).toEqual([]);
    expect(parseCart("{pas du json")).toEqual([]);
    expect(parseCart(JSON.stringify({ fixtureId: 1 }))).toEqual([]);
    const raw = JSON.stringify([item(1), item(1), { fixtureId: -2, home: "x", away: "y", kickoffAt: "" }, { fixtureId: 3 }, item(4)]);
    expect(parseCart(raw).map((i) => i.fixtureId)).toEqual([1, 4]);
    const many = JSON.stringify(Array.from({ length: 12 }, (_, i) => item(i + 1)));
    expect(parseCart(many)).toHaveLength(CART_MAX);
  });

  it("ajout, retrait, plein", () => {
    let r = toggleCartItem([], item(1));
    expect(r).toMatchObject({ added: true, full: false });
    r = toggleCartItem(r.items, item(1));
    expect(r).toMatchObject({ items: [], added: false });
    const full = Array.from({ length: CART_MAX }, (_, i) => item(i + 1));
    expect(toggleCartItem(full, item(99))).toMatchObject({ full: true, added: false });
    expect(toggleCartItem(full, item(99)).items).toHaveLength(CART_MAX);
  });
});

describe("état d'un match (mêmes règles que private.combo_leg_mode)", () => {
  const now = Date.parse("2026-12-12T17:00:00Z");
  const future = "2026-12-12T18:00:00Z";
  const past = "2026-12-12T16:00:00Z";
  it.each([
    [{ statusShort: "NS", kickoffAt: future }, null, "prematch"],
    [{ statusShort: "NS", kickoffAt: past }, null, "locked"],
    [{ statusShort: "1H", kickoffAt: past }, { isLive: true, statusShort: "1H" }, "live"],
    [{ statusShort: "1H", kickoffAt: past }, { isLive: true, statusShort: "ET" }, "locked"],
    [{ statusShort: "2H", kickoffAt: past }, null, "locked"],
    [{ statusShort: "FT", kickoffAt: past }, { isLive: false, statusShort: "FT" }, "finished"],
    [{ statusShort: "PST", kickoffAt: future }, null, "finished"],
  ] as const)("%o + %o → %s", (fixture, live, expected) => {
    expect(legPhase(fixture, live, now)).toBe(expected);
  });
});

const row = (over: Partial<VersionLegRow>): VersionLegRow => ({
  id: crypto.randomUUID(),
  version_id: "v1",
  fixture_id: 1,
  mode: "prematch",
  status: "succeeded",
  market: "MATCH_RESULT",
  selection: "1",
  selection_label: "Victoire H1",
  probability: 60,
  confidence: 55,
  risk: "medium",
  reasoning: "…",
  alternative: { market: "DOUBLE_CHANCE", selection: "1N", selection_label: "H1 ou nul", probability: 80 },
  credits_charged: 6,
  refunded_at: null,
  result: "pending",
  error: null,
  created_at: "2026-12-12T10:00:00Z",
  data_snapshot: { data_gaps: [] },
  ...over,
});

describe("pronostic en cours et analyse recalculée", () => {
  it("garde le plus récent réussi ; un échec plus récent ne l'efface pas", () => {
    const old = row({ created_at: "2026-12-12T10:00:00Z", probability: 55 });
    const fresh = row({ created_at: "2026-12-12T11:00:00Z", probability: 62 });
    const failed = row({ created_at: "2026-12-12T12:00:00Z", status: "failed", probability: null });
    expect(currentLegs([old, failed, fresh]).get(1)?.probability).toBe(62);
    const onlyFailed = row({ fixture_id: 2, status: "excluded", probability: null });
    expect(currentLegs([onlyFailed]).get(2)?.status).toBe("excluded");
  });

  it("analyse globale à partir de 2 pronostics réussis, données manquantes prises en compte", () => {
    const fixtures = [
      { fixtureId: 1, label: "H1 – A1", competitionId: 10, kickoffAt: "2026-12-12T18:00:00Z" },
      { fixtureId: 2, label: "H2 – A2", competitionId: 20, kickoffAt: "2026-12-13T18:00:00Z" },
    ];
    const one = currentLegs([row({ fixture_id: 1 })]);
    expect(currentSummary(fixtures, one)).toBeNull();
    const two = currentLegs([row({ fixture_id: 1, probability: 60 }), row({ fixture_id: 2, probability: 50, data_snapshot: { data_gaps: ["lineups"] } })]);
    const summary = currentSummary(fixtures, two);
    expect(summary?.combinedProbability).toBe(30);
    expect(summary?.weakest?.fixtureId).toBe(2);
    expect(summary?.dataGaps).toBe(true);
    expect(summary!.confidence).toBeLessThanOrEqual(60);
    // Un match retiré du combiné ne compte plus.
    expect(currentSummary(fixtures.slice(0, 1), two)).toBeNull();
  });
});

describe("réglages admin du Combiné", async () => {
  const { comboSettingsSchema, toComboSettingsRow } = await import("@/lib/admin/combo-settings");
  const base = {
    prematch_leg_cost: "6", live_surcharge: "2", regen_leg_cost: "3", min_legs: "2", max_legs: "8", discount_min_legs: "4", discount_pct: "10",
    regen_cooldown_prematch_s: "60", regen_cooldown_live_s: "20", cache_ttl_prematch_s: "1800", cache_ttl_live_s: "45",
    leg_timeout_prematch_ms: "25000", leg_timeout_live_ms: "12000", is_enabled: "on",
  };
  it("valeurs par défaut acceptées, remise convertie", () => {
    const parsed = comboSettingsSchema.parse(base);
    expect(toComboSettingsRow(parsed)).toMatchObject({ prematch_leg_cost: 6, discounts: [{ min_legs: 4, pct: 10 }], is_enabled: true });
    expect(toComboSettingsRow(comboSettingsSchema.parse({ ...base, discount_pct: "0", is_enabled: undefined }))).toMatchObject({ discounts: [], is_enabled: false });
  });
  it("refuse prix nul, décimales, min > max, remise excessive", () => {
    for (const bad of [{ prematch_leg_cost: "0" }, { regen_leg_cost: "2.5" }, { min_legs: "9", max_legs: "8" }, { discount_pct: "80" }, { leg_timeout_live_ms: "90000" }]) {
      expect(comboSettingsSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });
});
