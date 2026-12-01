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
  quotaLabel,
} from "./levels";

const MIGRATION = readFileSync("supabase/migrations/20261202090000_subscriptions.sql", "utf8");

describe("configuration centrale des abonnements", () => {
  it("chaque formule a un libellé et au moins une capacité annoncée", () => {
    for (const code of PLAN_CODES) {
      expect(PLAN_LABELS[code].length).toBeGreaterThan(2);
      expect(PLAN_FEATURES[code].length).toBeGreaterThan(0);
    }
    expect(isPlanCode("PREMIUM")).toBe(true);
    expect(isPlanCode("VIP_GRATUIT")).toBe(false);
  });

  it("prix, niveaux, quotas et catégories : identiques aux valeurs de départ en base", () => {
    expect(MIGRATION).toMatch(/\('STARTER',\s+'Starter',\s+2000, 30, 'essential',\s+array\['classic'\],\s+10,/);
    expect(MIGRATION).toMatch(/\('STANDARD',\s+'Standard',\s+3500, 30, 'intermediate', array\['classic', 'premium'\],\s+17,/);
    expect(MIGRATION).toMatch(/\('PREMIUM',\s+'Premium',\s+5000, 30, 'advanced',\s+array\['classic', 'premium', 'vip'\],\s+25,/);
    expect(MIGRATION).toMatch(/\('UNLIMITED', 'Illimité',\s+7000, 30, 'expert',\s+array\['classic', 'premium', 'vip'\],\s+null,/);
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
    expect(quotaLabel(1, 10)).toBe("1 pronostic restant sur 10");
    expect(quotaLabel(7, 10)).toBe("7 pronostics restants sur 10");
    expect(quotaLabel(-2, 10)).toBe("0 pronostic restant sur 10");
  });
});
