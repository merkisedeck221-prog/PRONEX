import { describe, expect, it } from "vitest";
import { RATE_LIMITS, rateLimitMessage } from "./rate-limit-rules";

describe("limitation des tentatives (audit E2)", () => {
  it("seuils raisonnables et noms acceptés par check_rate_limit (SQL)", () => {
    for (const [name, rule] of Object.entries(RATE_LIMITS)) {
      expect(name).toMatch(/^[a-z0-9_:-]{1,40}$/);
      expect(rule.max).toBeGreaterThanOrEqual(1);
      expect(rule.windowSeconds).toBeGreaterThan(0);
      expect(rule.windowSeconds).toBeLessThanOrEqual(86400);
    }
    expect(RATE_LIMITS.signin_email.max).toBeLessThan(RATE_LIMITS.signin_ip.max);
  });

  it("message en minutes, arrondi au supérieur, singulier / pluriel", () => {
    expect(rateLimitMessage(0)).toContain("1 minute.");
    expect(rateLimitMessage(59)).toContain("1 minute.");
    expect(rateLimitMessage(61)).toContain("2 minutes.");
    expect(rateLimitMessage(900)).toContain("15 minutes.");
  });
});
