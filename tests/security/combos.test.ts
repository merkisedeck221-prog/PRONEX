import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pricing from "@/tests/fixtures/combo-pricing-cases.json";
import { anonClient, createTestUser, deleteTestUser, type TestUser } from "./helpers";

/**
 * Combiné multi-matchs (09/12/2026) : règles d'accès vérifiées avec la clé PUBLIQUE.
 *  - combinés et versions privés (lecture par le propriétaire seulement) ;
 *  - aucune écriture directe : uniquement les fonctions SQL (auth.uid()) ;
 *  - fonctions du moteur (résultat, échec, cache) réservées au serveur ;
 *  - aucun débit sans lot : devis et lancement refusés.
 * Les scénarios de débit, remboursement, idempotence et concurrence ont été rejoués
 * sur la base de test (transaction annulée) : voir docs/PROGRESS.md (Combiné, étape 1).
 */

let alice: TestUser | undefined;
let bob: TestUser | undefined;
const terms = "2026-11-17T10:00:00.000Z";

beforeAll(async () => {
  alice = await createTestUser("combo-alice", { display_name: "Alice", country: "BJ", terms_accepted_at: terms });
  bob = await createTestUser("combo-bob", { display_name: "Bob", country: "BJ", terms_accepted_at: terms });
});

afterAll(async () => {
  await deleteTestUser(alice);
  await deleteTestUser(bob);
});

function users(): { a: TestUser; b: TestUser } {
  if (!alice || !bob) throw new Error("Préparation des tests incomplète");
  return { a: alice, b: bob };
}

describe("Combiné", () => {
  it("visiteur : aucun accès aux combinés ni aux fonctions", async () => {
    const anon = anonClient();
    for (const table of ["combos", "combo_legs", "combo_versions", "combo_version_legs", "combo_leg_cache"] as const) {
      const { data } = await anon.from(table).select("*").limit(1);
      expect(data ?? []).toEqual([]);
    }
    const { error } = await anon.rpc("create_combo", {});
    expect(error).not.toBeNull();
    const { data: settings } = await anon.from("combo_settings").select("prematch_leg_cost, max_legs").single();
    expect(settings?.max_legs).toBeGreaterThanOrEqual(2); // prix publics
  });

  it("utilisateur : combiné privé, invisible et non modifiable par un autre", async () => {
    const { a, b } = users();
    const { data: created, error } = await a.client.rpc("create_combo", { p_title: "Test sécurité" });
    expect(error).toBeNull();
    const comboId = (created as { combo_id: string }).combo_id;
    expect(comboId).toBeTruthy();

    const { data: seen } = await b.client.from("combos").select("id").eq("id", comboId);
    expect(seen ?? []).toEqual([]);
    for (const call of [
      b.client.rpc("get_combo_quote", { p_combo_id: comboId }),
      b.client.rpc("add_combo_leg", { p_combo_id: comboId, p_fixture_id: 1 }),
      b.client.rpc("archive_combo", { p_combo_id: comboId }),
      b.client.rpc("start_combo_version", {
        p_combo_id: comboId,
        p_fixture_ids: [],
        p_idempotency_key: crypto.randomUUID(),
        p_expected_credits: 0,
      }),
    ]) {
      const { data } = await call;
      expect(data).toMatchObject({ ok: false, code: "NOT_FOUND" });
    }
  });

  it("utilisateur : aucune écriture directe, aucune fonction du moteur", async () => {
    const { a } = users();
    const c = a.client;
    const { error: e1 } = await c.from("combos").insert({ user_id: a.id });
    expect(e1).not.toBeNull();
    const { error: e2 } = await c
      .from("combo_versions")
      .insert({ combo_id: crypto.randomUUID(), user_id: a.id, version_no: 1, kind: "full", idempotency_key: crypto.randomUUID() });
    expect(e2).not.toBeNull();
    const { error: e3 } = await c.from("combo_settings").update({ prematch_leg_cost: 0 }).eq("id", true).select();
    // non-admin : la mise à jour ne touche aucune ligne (ou est refusée)
    if (!e3) {
      const { data } = await c.from("combo_settings").select("prematch_leg_cost").single();
      expect(data?.prematch_leg_cost).toBeGreaterThan(0);
    }
    for (const [fn, args] of [
      ["complete_combo_leg", { p_leg_id: crypto.randomUUID(), p_result: {} }],
      ["fail_combo_leg", { p_leg_id: crypto.randomUUID(), p_error: "x" }],
      ["finish_combo_version", { p_version_id: crypto.randomUUID(), p_summary: {} }],
      ["claim_combo_cache", { p_key: "abcdefghij", p_fixture_id: 1 }],
      ["fill_combo_cache", { p_key: "abcdefghij", p_output: {}, p_ttl_s: 10 }],
      ["expire_stale_combo_versions", {}],
      ["settle_combo_legs", {}],
    ] as const) {
      const { error } = await c.rpc(fn as never, args as never);
      expect(error, fn).not.toBeNull();
    }
  });

  it("statistiques du Combiné réservées aux administrateurs", async () => {
    const { a } = users();
    const { data } = await a.client.rpc("admin_combo_stats", { p_days: 7 });
    expect(data).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const { error } = await anonClient().rpc("admin_combo_stats", { p_days: 7 });
    expect(error).not.toBeNull();
  });

  it("utilisateur sans pack : combiné vide refusé, aucun débit possible", async () => {
    const { a } = users();
    const { data: created } = await a.client.rpc("create_combo", {});
    const comboId = (created as { combo_id: string }).combo_id;
    const { data: quote } = await a.client.rpc("get_combo_quote", { p_combo_id: comboId });
    expect(quote).toMatchObject({ ok: false });
    const { data: start } = await a.client.rpc("start_combo_version", {
      p_combo_id: comboId,
      p_fixture_ids: null as never,
      p_idempotency_key: crypto.randomUUID(),
      p_expected_credits: 0,
    });
    expect(start).toMatchObject({ ok: false });
    const { data: versions } = await a.client.from("combo_versions").select("id").eq("combo_id", comboId);
    expect(versions ?? []).toEqual([]);
  });

  it("prix : la base répartit la remise exactement comme lib/combos/pricing.ts", async () => {
    const { a } = users();
    for (const c of pricing.allocation) {
      const { data, error } = await a.client.rpc("combo_allocate_prices", { p_bases: c.bases, p_pct: c.pct });
      expect(error).toBeNull();
      expect(data).toEqual(c.expected);
    }
  });
});
