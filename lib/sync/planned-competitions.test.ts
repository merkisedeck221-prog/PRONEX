import { describe, expect, it } from "vitest";
import type { LeagueItem } from "@/lib/api-football/schemas";
import { checkPlannedLeague, pickTopDivision, PLANNED_CUPS } from "./jobs-planned-competitions";

function league(id: number, name: string, country: string, type = "Cup", current = true): LeagueItem {
  return {
    league: { id, name, type, logo: null },
    country: { name: country },
    seasons: [{ year: 2026, start: null, end: null, current, coverage: { standings: false } }],
  };
}

const faCup = PLANNED_CUPS.find((c) => c.apiLeagueId === 45)!;

describe("checkPlannedLeague : rien n'est activé sans vérification /leagues", () => {
  it("accepte une réponse conforme", () => {
    expect(checkPlannedLeague(faCup, league(45, "FA Cup", "England"))).toEqual({ ok: true });
  });
  it("refuse une compétition inconnue, d'un autre pays, d'un autre nom ou sans saison en cours", () => {
    expect(checkPlannedLeague(faCup, undefined)).toMatchObject({ ok: false });
    expect(checkPlannedLeague(faCup, league(45, "FA Cup", "Wales"))).toMatchObject({ ok: false, reason: expect.stringContaining("pays") });
    expect(checkPlannedLeague(faCup, league(45, "Community Shield", "England"))).toMatchObject({ ok: false, reason: expect.stringContaining("nom") });
    expect(checkPlannedLeague(faCup, league(45, "FA Cup", "England", "Cup", false))).toMatchObject({ ok: false, reason: "aucune saison en cours" });
  });
  it("ignore accents et casse (DFB-Pokal, Coupe de France)", () => {
    const dfb = PLANNED_CUPS.find((c) => c.apiLeagueId === 81)!;
    expect(checkPlannedLeague(dfb, league(81, "DFB Pokal", "Germany"))).toEqual({ ok: true });
  });
});

describe("pickTopDivision (Bénin)", () => {
  it("choisit la première division avec une saison en cours", () => {
    const top = pickTopDivision([league(900, "Coupe du Bénin", "Benin"), league(902, "Ligue 2", "Benin", "League"), league(901, "Ligue Pro", "Benin", "League")]);
    expect(top?.league.id).toBe(901);
  });
  it("aucun championnat en cours : rien", () => {
    expect(pickTopDivision([league(901, "Ligue Pro", "Benin", "League", false)])).toBeNull();
    expect(pickTopDivision([])).toBeNull();
  });
});
