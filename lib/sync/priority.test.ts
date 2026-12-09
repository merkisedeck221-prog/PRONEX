import { describe, expect, it } from "vitest";
import { MAJOR_COMPETITION_MAX_SORT_ORDER, prioritizeCandidates } from "./jobs-ai";

/** Dossiers et analyses automatiques : grands championnats d'abord, puis heure du match. */
describe("prioritizeCandidates", () => {
  it("place les grands championnats avant les autres, chacun par heure de coup d'envoi", () => {
    const ids = prioritizeCandidates([
      { id: 1, kickoff_at: "2026-12-09T12:00:00Z", sort_order: 420 }, // Algérie, le plus tôt
      { id: 2, kickoff_at: "2026-12-10T20:00:00Z", sort_order: 10 }, // Premier League, demain soir
      { id: 3, kickoff_at: "2026-12-09T18:00:00Z", sort_order: 50 }, // Ligue 1, ce soir
      { id: 4, kickoff_at: "2026-12-09T15:00:00Z", sort_order: 140 }, // Championship
      { id: 5, kickoff_at: "2026-12-09T18:00:00Z", sort_order: 20 }, // LaLiga, même heure que 3
    ]);
    expect(ids).toEqual([3, 5, 2, 1, 4]);
  });

  it("le seuil couvre les compétitions de tête (Ligue des nations = 110) mais pas les deuxièmes divisions (140)", () => {
    expect(110).toBeLessThan(MAJOR_COMPETITION_MAX_SORT_ORDER);
    expect(140).toBeGreaterThanOrEqual(MAJOR_COMPETITION_MAX_SORT_ORDER);
  });
});
