import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AI_LEVEL_LABELS,
  CATEGORIES,
  MIN_PLAN_FOR_CATEGORY,
  PLAN_CODES,
  PLAN_FEATURES,
  PLAN_LABELS,
  aiLevelLabel,
  depthLabel,
  isPlanCode,
  isSubscriptionPlan,
  offerLabel,
  packCreditsLabel,
  quotaLabel,
} from "./levels";

const MIGRATION = readFileSync("supabase/migrations/20261202090000_subscriptions.sql", "utf8");
const PACKS = readFileSync("supabase/migrations/20261202100000_credit_pack_lots.sql", "utf8");

describe("configuration centrale des abonnements", () => {
  it("chaque formule a un libellé et au moins une capacité annoncée", () => {
    for (const code of PLAN_CODES) {
      expect(PLAN_LABELS[code].length).toBeGreaterThan(2);
      expect(PLAN_FEATURES[code].length).toBeGreaterThan(0);
    }
    expect(isPlanCode("PREMIUM")).toBe(true);
    expect(isPlanCode("VIP_GRATUIT")).toBe(false);
  });

  it("prix, niveaux et catégories : identiques aux valeurs de départ en base", () => {
    expect(MIGRATION).toMatch(/\('STARTER',\s+'Starter',\s+2000, 30, 'essential',\s+array\['classic'\],/);
    expect(MIGRATION).toMatch(/\('STANDARD',\s+'Standard',\s+3500, 30, 'intermediate', array\['classic', 'premium'\],/);
    expect(MIGRATION).toMatch(/\('PREMIUM',\s+'Premium',\s+5000, 30, 'advanced',\s+array\['classic', 'premium', 'vip'\],/);
    expect(MIGRATION).toMatch(/\('UNLIMITED', 'Illimité',\s+7000, 30, 'expert',\s+array\['classic', 'premium', 'vip'\],/);
  });

  it("packs : 18 / 30 / 42 crédits à 6 crédits le pronostic (3 / 5 / 7) ; Illimité sans crédits", () => {
    expect(PACKS).toMatch(/kind = 'pack', unit_cost = 6, monthly_quota = 18,[^;]*where code = 'STARTER'/);
    expect(PACKS).toMatch(/kind = 'pack', unit_cost = 6, monthly_quota = 30,[^;]*where code = 'STANDARD'/);
    expect(PACKS).toMatch(/kind = 'pack', unit_cost = 6, monthly_quota = 42,[^;]*where code = 'PREMIUM'/);
    expect(PACKS).toMatch(/set kind = 'subscription', unit_cost = 0, monthly_quota = null where code = 'UNLIMITED'/);
    expect(isSubscriptionPlan("UNLIMITED")).toBe(true);
    expect(isSubscriptionPlan("PREMIUM")).toBe(false);
    expect(offerLabel("STARTER")).toBe("Pack Starter");
    expect(offerLabel("UNLIMITED")).toBe("Abonnement Illimité");
    expect(packCreditsLabel(18, 6)).toBe("18 crédits · 3 pronostics");
    expect(packCreditsLabel(6, 6)).toBe("6 crédits · 1 pronostic");
  });

  it("la formule minimale affichée pour chaque catégorie correspond bien aux catégories en base", () => {
    expect(MIN_PLAN_FOR_CATEGORY).toEqual({ classic: "STARTER", premium: "STANDARD", vip: "PREMIUM" });
    for (const category of CATEGORIES) expect(PLAN_CODES).toContain(MIN_PLAN_FOR_CATEGORY[category]);
  });

  it("libellés des niveaux et du quota", () => {
    expect(aiLevelLabel("essential")).toBe(AI_LEVEL_LABELS.essential);
    expect(aiLevelLabel(null)).toBe("Complet");
    expect(depthLabel("advanced")).toBe("Analyse avancé");
    expect(quotaLabel(null, null)).toBe("Pronostics illimités");
    expect(quotaLabel(1, 18)).toBe("1 crédit restant sur 18");
    expect(quotaLabel(12, 18)).toBe("12 crédits restants sur 18");
    expect(quotaLabel(-2, 18)).toBe("0 crédit restant sur 18");
  });
});
