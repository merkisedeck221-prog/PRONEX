import { describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/sync/runner";
import { generateLiveLines, type LiveGenerateDeps } from "./generate";

/** Faux client Supabase : live_fixtures, live_events et rpc save_live_lines. */
function fakeDb(rows: unknown[], reds: unknown[] = [], save: unknown = { ok: true, coupon_id: "c1", credits_spent: 6 }) {
  const rpc = vi.fn(async () => ({ data: save, error: null }));
  const query = (data: unknown[]) => {
    const q = {
      select: () => q,
      in: () => q,
      eq: () => q,
      then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data, error: null }),
    };
    return q;
  };
  const db = { from: (table: string) => query(table === "live_fixtures" ? rows : reds), rpc } as unknown as DB;
  return { db, rpc };
}

const row = (over: Record<string, unknown> = {}) => ({
  fixture_id: 7,
  status_short: "2H",
  elapsed: 70,
  extra: null,
  goals_home: 1,
  goals_away: 0,
  is_live: true,
  event_version: 4,
  stats: null,
  odds: { "RESULT:1": 1.4 },
  fixtures: { home: { name: "Lyon" }, away: { name: "Nice" } },
  ...over,
});

function deps(db: DB, explain: LiveGenerateDeps["explain"] = async () => new Map()): LiveGenerateDeps {
  return { db, refreshDetails: vi.fn(async () => {}), explain };
}

const input = { userId: "u1", fixtureIds: [7], couponId: null, replaceLineId: null };

describe("générateur de coupons live", () => {
  it("enregistre une ligne avec la version d'événements, le score et la cote du direct", async () => {
    const { db, rpc } = fakeDb([row()]);
    const result = await generateLiveLines(input, deps(db));
    expect(result).toEqual({ ok: true, couponId: "c1", creditsSpent: 6 });
    const call = rpc.mock.calls[0] as unknown as [string, { p_user_id: string; p_coupon_id: null; p_lines: Record<string, unknown>[] }];
    expect(call[0]).toBe("save_live_lines");
    expect(call[1].p_user_id).toBe("u1");
    const line = call[1].p_lines[0]!;
    expect(line).toMatchObject({ fixture_id: 7, minute_at: 70, score_home_at: 1, score_away_at: 0, event_version_at: 4 });
    expect(typeof line.probability).toBe("number");
    expect(String(line.explanation)).toContain("Lyon 1-0 Nice"); // repli rédigé par le code
  });

  it("garde l'explication de l'IA si elle ne cite que des faits, sinon la remplace", async () => {
    const good = "Lyon mène 1-0 à la 70e minute et Nice peine à revenir dans ce match.";
    const { db, rpc } = fakeDb([row()]);
    await generateLiveLines(input, deps(db, async () => new Map([["7", good]])));
    expect((rpc.mock.calls[0] as unknown as [string, { p_lines: { explanation: string }[] }])[1].p_lines[0]!.explanation).toBe(good);

    const { db: db2, rpc: rpc2 } = fakeDb([row()]);
    await generateLiveLines(input, deps(db2, async () => new Map([["7", "Lyon a déjà 12 tirs cadrés et mène 3-0 : victoire assurée."]])));
    expect((rpc2.mock.calls[0] as unknown as [string, { p_lines: { explanation: string }[] }])[1].p_lines[0]!.explanation).not.toContain("12");
  });

  it("l'IA ou les statistiques indisponibles ne bloquent pas la génération", async () => {
    const { db } = fakeDb([row()]);
    const d = deps(db, async () => {
      throw new Error("quota OpenAI");
    });
    d.refreshDetails = async () => {
      throw new Error("API-Football indisponible");
    };
    expect((await generateLiveLines(input, d)).ok).toBe(true);
  });

  it("match plus en direct ou en prolongation : refus, aucun enregistrement ni débit", async () => {
    for (const r of [row({ is_live: false }), row({ status_short: "ET" }), row({ status_short: "P" })]) {
      const { db, rpc } = fakeDb([r]);
      const result = await generateLiveLines(input, deps(db));
      expect(result).toMatchObject({ ok: false, code: "LIVE_CLOSED" });
      expect(rpc).not.toHaveBeenCalled();
    }
    const { db, rpc } = fakeDb([]);
    expect((await generateLiveLines(input, deps(db))).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refus de la base (crédits, score changé) renvoyé tel quel", async () => {
    const { db } = fakeDb([row()], [], { ok: false, code: "LIVE_CHANGED", message: "Le score vient de changer." });
    expect(await generateLiveLines(input, deps(db))).toEqual({ ok: false, code: "LIVE_CHANGED", message: "Le score vient de changer." });
  });

  it("un carton rouge du direct est pris en compte et mentionné", async () => {
    const { db, rpc } = fakeDb([row()], [{ fixture_id: 7, team_side: "away" }]);
    await generateLiveLines(input, deps(db));
    expect((rpc.mock.calls[0] as unknown as [string, { p_lines: { explanation: string }[] }])[1].p_lines[0]!.explanation).toContain("Nice est réduit à 10");
  });
});
