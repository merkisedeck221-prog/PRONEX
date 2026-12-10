import { describe, expect, it } from "vitest";
import { freeTopupSettingsSchema } from "./free-topup-settings";

const ok = { enabled: true, min_xof: "1000", max_xof: "500000", xof_per_credit: "120" };

describe("freeTopupSettingsSchema", () => {
  it("accepte des réglages cohérents", () => {
    expect(freeTopupSettingsSchema.parse(ok)).toEqual({ enabled: true, min_xof: 1000, max_xof: 500000, xof_per_credit: 120 });
  });
  it("refuse un minimum supérieur au maximum", () => {
    expect(freeTopupSettingsSchema.safeParse({ ...ok, min_xof: "600000" }).success).toBe(false);
  });
  it("refuse un minimum qui ne donne aucun crédit", () => {
    expect(freeTopupSettingsSchema.safeParse({ ...ok, xof_per_credit: "2000" }).success).toBe(false);
  });
  it("refuse les valeurs non entières, nulles ou hors bornes", () => {
    for (const bad of [{ min_xof: "1000.5" }, { xof_per_credit: "0" }, { min_xof: "50" }, { max_xof: "99999999" }, { min_xof: "abc" }]) {
      expect(freeTopupSettingsSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    }
  });
});
