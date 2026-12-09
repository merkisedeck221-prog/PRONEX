import { describe, expect, it } from "vitest";
import shared from "@/tests/fixtures/combo-pricing-cases.json";
import { comboCacheKey, liveFingerprint, prematchFingerprint } from "./fingerprint";
import { allocatePrices, discountPct, legBase, quoteCombo, type ComboLegPriceInput, type ComboPricingSettings } from "./pricing";
import {
  checkSummaryText,
  combinedProbability,
  correlationPenalty,
  summarizeCombo,
  templateSummaryText,
  type SummaryLeg,
} from "./summary";

const settings = shared.settings as ComboPricingSettings;

describe("prix (table partagée TypeScript ↔ SQL)", () => {
  it.each(shared.allocation)("répartition $bases à -$pct % → $expected", (c) => {
    expect(allocatePrices(c.bases, c.pct)).toEqual(c.expected);
  });

  it.each(shared.discount)("remise pour $legs matchs → $expected %", (c) => {
    expect(discountPct(c.discounts, c.legs)).toBe(c.expected);
  });

  it.each(shared.quotes)("devis %#", (c) => {
    const q = quoteCombo(settings, c.legs as ComboLegPriceInput[]);
    expect({ prices: q.prices, subtotal: q.subtotal, discountPct: q.discountPct, total: q.total }).toEqual(c.expected);
  });

  it("le total réparti vaut toujours la somme remisée, jamais plus que le prix de base", () => {
    for (let n = 1; n <= 8; n++) {
      for (const pct of [0, 5, 10, 15, 33]) {
        const bases = Array.from({ length: n }, (_, i) => (i % 3 === 0 ? 8 : i % 3 === 1 ? 6 : 3));
        const prices = allocatePrices(bases, pct);
        const sum = bases.reduce((a, b) => a + b, 0);
        expect(prices.reduce((a, b) => a + b, 0)).toBe(Math.floor((sum * (100 - pct)) / 100));
        prices.forEach((p, i) => expect(p).toBeLessThanOrEqual(bases[i]!));
        prices.forEach((p) => expect(Number.isInteger(p) && p >= 0).toBe(true));
      }
    }
  });

  it("prix de base : avant-match, direct, régénération, exclu", () => {
    expect(legBase(settings, { mode: "prematch", isRegen: false })).toBe(6);
    expect(legBase(settings, { mode: "live", isRegen: false })).toBe(8);
    expect(legBase(settings, { mode: "prematch", isRegen: true })).toBe(3);
    expect(legBase(settings, { mode: null, isRegen: false })).toBe(0);
  });
});

describe("empreinte des données", () => {
  const base = {
    contextUpdatedAt: "2026-12-09T10:00:00Z",
    lineupsAvailable: false,
    injuriesCount: 2,
    odds: { home: 2.1, draw: 3.2, away: 3.55 },
    kickoffAt: "2026-12-10T19:00:00Z",
  };

  it("avant-match : change avec les compositions, les blessures, les cotes ou le dossier", () => {
    const fp = prematchFingerprint(base);
    expect(prematchFingerprint({ ...base })).toBe(fp);
    expect(prematchFingerprint({ ...base, lineupsAvailable: true })).not.toBe(fp);
    expect(prematchFingerprint({ ...base, injuriesCount: 3 })).not.toBe(fp);
    expect(prematchFingerprint({ ...base, odds: { home: 2.4, draw: 3.2, away: 3.55 } })).not.toBe(fp);
    expect(prematchFingerprint({ ...base, contextUpdatedAt: "2026-12-09T11:00:00Z" })).not.toBe(fp);
    // bruit de cote ignoré (arrondi au dixième)
    expect(prematchFingerprint({ ...base, odds: { home: 2.11, draw: 3.2, away: 3.55 } })).toBe(fp);
  });

  it("direct : change avec un événement ou une tranche de 5 minutes", () => {
    const fp = liveFingerprint({ eventVersion: 3, status: "2H", minute: 61 });
    expect(liveFingerprint({ eventVersion: 3, status: "2H", minute: 64 })).toBe(fp);
    expect(liveFingerprint({ eventVersion: 3, status: "2H", minute: 65 })).not.toBe(fp);
    expect(liveFingerprint({ eventVersion: 4, status: "2H", minute: 61 })).not.toBe(fp);
  });

  it("clé de cache : dépend du niveau, du marché imposé, des catégories et de la version du prompt", () => {
    const k = { fixtureId: 12, mode: "prematch" as const, forcedMarket: null, aiLevel: "essential", categories: ["classic"], fingerprint: "x", promptVersion: "combo-v1" };
    const key = comboCacheKey(k);
    expect(key.startsWith("combo:12:prematch:")).toBe(true);
    expect(comboCacheKey({ ...k, categories: ["classic"] })).toBe(key);
    expect(comboCacheKey({ ...k, aiLevel: "expert" })).not.toBe(key);
    expect(comboCacheKey({ ...k, forcedMarket: "BTTS" })).not.toBe(key);
    expect(comboCacheKey({ ...k, categories: ["classic", "premium"] })).not.toBe(key);
    expect(comboCacheKey({ ...k, promptVersion: "combo-v2" })).not.toBe(key);
    expect(key.length).toBeLessThanOrEqual(300);
  });
});

function leg(over: Partial<SummaryLeg> & { fixtureId: number }): SummaryLeg {
  return {
    label: `Match ${over.fixtureId}`,
    competitionId: over.fixtureId,
    kickoffAt: "2026-12-10T19:00:00Z",
    market: "MATCH_RESULT",
    selection: "1",
    selectionLabel: "Victoire domicile",
    probability: 60,
    confidence: 60,
    risk: "medium",
    alternative: null,
    dataGaps: [],
    ...over,
  };
}

describe("analyse globale", () => {
  it("probabilité combinée = produit, réduite si même compétition et même créneau", () => {
    expect(combinedProbability([60, 50], 0)).toBe(30);
    expect(correlationPenalty([leg({ fixtureId: 1 }), leg({ fixtureId: 2 })])).toBe(0);
    const same = [leg({ fixtureId: 1, competitionId: 7 }), leg({ fixtureId: 2, competitionId: 7, kickoffAt: "2026-12-10T20:00:00Z" })];
    expect(correlationPenalty(same)).toBeCloseTo(0.02);
    const far = [leg({ fixtureId: 1, competitionId: 7 }), leg({ fixtureId: 2, competitionId: 7, kickoffAt: "2026-12-11T20:00:00Z" })];
    expect(correlationPenalty(far)).toBe(0);
    const many = Array.from({ length: 8 }, (_, i) => leg({ fixtureId: i + 1, competitionId: 7 }));
    expect(correlationPenalty(many)).toBe(0.1);
  });

  it("maillon faible, alternative plus sûre et risque", () => {
    const s = summarizeCombo([
      leg({ fixtureId: 1, probability: 70 }),
      leg({ fixtureId: 2, probability: 45, alternative: { market: "DOUBLE_CHANCE", selection: "1X", selectionLabel: "Domicile ou nul", probability: 72 } }),
      leg({ fixtureId: 3, probability: 65 }),
    ])!;
    expect(s.combinedProbability).toBe(20.5);
    expect(s.weakest).toEqual({ fixtureId: 2, label: "Match 2", probability: 45 });
    expect(s.saferAlternative?.combinedProbability).toBe(32.8);
    expect(s.risk).toBe("medium");
    expect(s.confidence).toBeLessThan(60); // érodée par le nombre de matchs
  });

  it("confiance plafonnée si des données manquent, toujours bornée", () => {
    const full = summarizeCombo([leg({ fixtureId: 1, confidence: 90 }), leg({ fixtureId: 2, confidence: 90 })])!;
    expect(full.confidence).toBeLessThanOrEqual(90);
    const gaps = summarizeCombo([leg({ fixtureId: 1, confidence: 90, dataGaps: ["lineups"] }), leg({ fixtureId: 2, confidence: 90 })])!;
    expect(gaps.confidence).toBeLessThanOrEqual(60);
    expect(gaps.dataGaps).toBe(true);
    const low = summarizeCombo(Array.from({ length: 8 }, (_, i) => leg({ fixtureId: i + 1, confidence: 5, dataGaps: ["x"] })))!;
    expect(low.confidence).toBe(5);
    expect(low.risk).toBe("high");
  });

  it("un match à haut risque empêche un risque global « faible »", () => {
    const s = summarizeCombo([leg({ fixtureId: 1, probability: 90, risk: "high" }), leg({ fixtureId: 2, probability: 90 })])!;
    expect(s.combinedProbability).toBe(81);
    expect(s.risk).toBe("medium");
  });

  it("texte global : gabarit accepté par la vérification, chiffres inventés rejetés", () => {
    const legs = [leg({ fixtureId: 1, probability: 70 }), leg({ fixtureId: 2, probability: 55 })];
    const s = summarizeCombo(legs)!;
    const text = templateSummaryText(s);
    expect(checkSummaryText(text, s, legs)).toBe(text);
    expect(checkSummaryText("Ce combiné a 75 % de chances de passer, foncez sur les deux matchs.", s, legs)).toBeNull();
    expect(checkSummaryText("Combiné solide, gain garanti sur ces deux matchs bien choisis.", s, legs)).toBeNull();
    expect(checkSummaryText(42, s, legs)).toBeNull();
    expect(summarizeCombo([])).toBeNull();
  });
});
