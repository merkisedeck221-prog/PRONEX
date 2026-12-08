import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonClient, createTestUser, deleteTestUser, type TestUser } from "./helpers";

/**
 * Module Live (08/12/2026) : règles d'accès vérifiées avec la clé PUBLIQUE.
 *  - coupons live privés, écrits uniquement par save_live_lines (service_role) ;
 *  - direct lisible par les connectés, sans statistiques ni cotes brutes ;
 *  - aucune écriture directe sur les tables Live.
 */

let alice: TestUser | undefined;
const terms = "2026-11-17T10:00:00.000Z";

beforeAll(async () => {
  alice = await createTestUser("live-alice", { display_name: "Alice", country: "BJ", terms_accepted_at: terms });
});

afterAll(async () => {
  await deleteTestUser(alice);
});

function user(): TestUser {
  if (!alice) throw new Error("Préparation des tests incomplète");
  return alice;
}

describe("Module Live", () => {
  it("visiteur : aucun accès au direct ni aux coupons", async () => {
    const anon = anonClient();
    for (const table of ["live_fixtures", "live_events", "live_coupons", "live_coupon_lines"] as const) {
      const { data } = await anon.from(table).select("*").limit(1);
      expect(data ?? []).toEqual([]);
    }
    const { error } = await anon.rpc("get_live_quote", { p_lines: 1 });
    expect(error).not.toBeNull();
  });

  it("utilisateur : statistiques et cotes brutes illisibles", async () => {
    const { error } = await user().client.from("live_fixtures").select("stats, odds").limit(1);
    expect(error).not.toBeNull();
    const { error: ok } = await user().client.from("live_fixtures").select("fixture_id, goals_home, event_version").limit(1);
    expect(ok).toBeNull();
  });

  it("utilisateur : aucune écriture directe, ni enregistrement de lignes sans passer par le serveur", async () => {
    const c = user().client;
    const { error: e1 } = await c.from("live_coupons").insert({ user_id: user().id });
    expect(e1).not.toBeNull();
    const { error: e2 } = await c.from("live_events").insert({ fixture_id: 1, position: 0, kind: "goal", minute: 1, team_side: "home" });
    expect(e2).not.toBeNull();
    const { error: e4 } = await c.rpc("save_live_lines", { p_user_id: user().id, p_coupon_id: null, p_lines: [] });
    expect(e4).not.toBeNull();
    const { error: e3 } = await c.from("live_fixtures").update({ goals_home: 9 }).eq("fixture_id", 1);
    expect(e3).not.toBeNull(); // aucun droit UPDATE pour authenticated
    const { error: e5 } = await c.rpc("settle_live_lines");
    expect(e5).not.toBeNull();
  });

  it("utilisateur sans pack : devis refusé avant toute génération", async () => {
    const { data, error } = await user().client.rpc("get_live_quote", { p_lines: 1 });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: false });
  });
});
