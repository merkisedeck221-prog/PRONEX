import { describe, expect, it } from "vitest";
import { countrySchema, timezoneSchema } from "@/lib/auth/schemas";
import { dayKey, formatTime } from "@/lib/utils/dates";
import {
  COUNTRY_OPTIONS,
  COUNTRY_TIMEZONES,
  DEFAULT_COUNTRY,
  DEFAULT_TIMEZONE,
  PRIORITY_COUNTRY_CODES,
  getTimezoneOptions,
  isCountryCode,
  isValidTimezone,
  timezoneLabel,
  utcOffsetLabel,
} from "@/lib/utils/locales";

describe("pays", () => {
  it("propose les pays couverts par SasPay en tête, Bénin d'abord", () => {
    expect(COUNTRY_OPTIONS[0]?.value).toBe(DEFAULT_COUNTRY);
    expect(COUNTRY_OPTIONS.slice(0, PRIORITY_COUNTRY_CODES.length).map((o) => o.value)).toEqual([...PRIORITY_COUNTRY_CODES]);
  });

  it("contient les pays francophones demandés", () => {
    for (const code of ["BJ", "BF", "CI", "ML", "NE", "SN", "TG", "GN", "CM", "CG", "GA", "CD"]) {
      expect(isCountryCode(code)).toBe(true);
      expect(countrySchema.safeParse(code).success).toBe(true);
    }
  });

  it("libellés en français et codes uniques", () => {
    expect(COUNTRY_OPTIONS.find((o) => o.value === "SN")?.label).toBe("Sénégal");
    expect(new Set(COUNTRY_OPTIONS.map((o) => o.value)).size).toBe(COUNTRY_OPTIONS.length);
  });

  it("refuse un code inconnu", () => {
    expect(isCountryCode("XX")).toBe(false);
    expect(countrySchema.safeParse("XX").success).toBe(false);
  });
});

describe("fuseaux horaires", () => {
  it("chaque pays prioritaire a au moins un fuseau valide", () => {
    for (const code of PRIORITY_COUNTRY_CODES) {
      expect(COUNTRY_TIMEZONES[code].length).toBeGreaterThan(0);
      for (const tz of COUNTRY_TIMEZONES[code]) expect(isValidTimezone(tz)).toBe(true);
    }
  });

  it("valide les fuseaux IANA et respecte le format de la base", () => {
    expect(timezoneSchema.safeParse(DEFAULT_TIMEZONE).success).toBe(true);
    expect(timezoneSchema.safeParse("America/Argentina/Buenos_Aires").success).toBe(true);
    expect(timezoneSchema.safeParse("Mars/Olympus").success).toBe(false);
    expect(timezoneSchema.safeParse("Africa/Dakar; DROP").success).toBe(false);
  });

  it("liste les fuseaux prioritaires d'abord, sans doublon", () => {
    const options = getTimezoneOptions();
    expect(options[0]?.value).toBe("Africa/Porto-Novo");
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    expect(options.some((o) => o.value === "Europe/Paris")).toBe(true);
  });

  it("décalages et libellés", () => {
    const at = new Date("2026-12-07T12:00:00Z");
    expect(utcOffsetLabel("Africa/Dakar", at)).toBe("UTC");
    expect(utcOffsetLabel("Africa/Porto-Novo", at)).toBe("UTC+1");
    expect(utcOffsetLabel("Africa/Lusaka", at)).toBe("UTC+2");
    expect(utcOffsetLabel("Africa/Nairobi", at)).toBe("UTC+3");
    expect(timezoneLabel("Africa/Dakar")).toContain("Sénégal (Dakar)");
  });

  it("un match à 23:30 UTC s'affiche au bon jour dans chaque ville", () => {
    const kickoff = "2026-12-12T23:30:00Z";
    expect([formatTime(kickoff, "Africa/Dakar"), dayKey(kickoff, "Africa/Dakar")]).toEqual(["23:30", "2026-12-12"]);
    expect([formatTime(kickoff, "Africa/Porto-Novo"), dayKey(kickoff, "Africa/Porto-Novo")]).toEqual(["00:30", "2026-12-13"]);
    expect([formatTime(kickoff, "Africa/Lusaka"), dayKey(kickoff, "Africa/Lusaka")]).toEqual(["01:30", "2026-12-13"]);
    expect([formatTime(kickoff, "Africa/Nairobi"), dayKey(kickoff, "Africa/Nairobi")]).toEqual(["02:30", "2026-12-13"]);
  });
});
