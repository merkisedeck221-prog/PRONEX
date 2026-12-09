import { describe, expect, it } from "vitest";
import { orderByLeastRecentlySynced, syncStandings } from "./jobs";
import type { SyncContext } from "./runner";

/**
 * Rotation des synchronisations (09/12/2026) : quand la limite de temps coupe
 * une tâche, l'exécution suivante commence par les compétitions synchronisées
 * le moins récemment (celles de fin de liste ne sont plus oubliées).
 */

describe("orderByLeastRecentlySynced", () => {
  const list = [
    { id: 1, sort_order: 10 },
    { id: 2, sort_order: 20 },
    { id: 3, sort_order: 30 },
    { id: 4, sort_order: 40 },
  ];

  it("sans historique : ordre d'affichage", () => {
    expect(orderByLeastRecentlySynced(list, new Map()).map((c) => c.id)).toEqual([1, 2, 3, 4]);
  });

  it("jamais synchronisées d'abord, puis la plus ancienne tentative", () => {
    const last = new Map([
      [1, "2026-12-08T10:00:00Z"],
      [2, "2026-12-08T09:00:00Z"],
      [4, "2026-12-08T11:00:00Z"],
    ]);
    expect(orderByLeastRecentlySynced(list, last).map((c) => c.id)).toEqual([3, 2, 1, 4]);
  });
});

/** Base simulée : competitions + competition_sync_state (seules tables lues par la boucle). */
function fakeContext(competitionCount: number, callsPerRun: number) {
  const competitions = Array.from({ length: competitionCount }, (_, i) => ({
    id: i + 1,
    name: `C${i + 1}`,
    sort_order: (i + 1) * 10,
    current_season: 2026,
    type: "league",
    coverage: {},
    category: "club_league",
    api_league_id: 1000 + i,
    is_active: true,
  }));
  const state = new Map<number, string>();
  let clock = Date.parse("2026-12-09T00:00:00Z");
  const db = {
    from(table: string) {
      if (table === "competitions") {
        return { select: () => ({ eq: () => ({ order: async () => ({ data: competitions, error: null }) }) }) };
      }
      if (table === "competition_sync_state") {
        return {
          select: () => ({
            eq: async () => ({ data: [...state].map(([competition_id, synced_at]) => ({ competition_id, synced_at })), error: null }),
          }),
          upsert: async (row: { competition_id: number }) => {
            clock += 1000;
            state.set(row.competition_id, new Date(clock).toISOString());
            return { error: null };
          },
        };
      }
      throw new Error(`table inattendue : ${table}`);
    },
  };

  async function run(): Promise<number[]> {
    const called: number[] = [];
    let calls = 0;
    const ctx = {
      db,
      now: new Date(),
      api: {
        get: async (_endpoint: string, params: { league: number }) => {
          calls += 1;
          called.push(params.league - 1000 + 1);
          return { data: [] };
        },
      },
      // Temps suffisant pour `callsPerRun` appels, puis limite atteinte.
      timeLeft: () => (calls < callsPerRun ? 60_000 : 0),
      processed: () => {},
      error: () => {},
      details: {},
    } as unknown as SyncContext;
    await syncStandings(ctx);
    return called;
  }

  return { run };
}

describe("syncStandings : rotation quand la limite de temps est atteinte", () => {
  it("reprend là où l'exécution précédente s'est arrêtée", async () => {
    const { run } = fakeContext(5, 2);
    expect(await run()).toEqual([1, 2]);
    expect(await run()).toEqual([3, 4]);
    expect(await run()).toEqual([5, 1]);
    expect(await run()).toEqual([2, 3]);
  });
});
