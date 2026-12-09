import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseQuote, parseRefusal, parseStart, refusalHttpStatus } from "./schemas";
import { createSseChannel, parseSseBuffer, sseChunk } from "./sse";
import type { ComboEvent } from "./types";

/**
 * Étape 4 du Combiné : schémas des réponses SQL, flux SSE, route de génération
 * (session, limites, refus, reprise, flux) et Server Actions (identifiants seulement).
 */

const USER = "00000000-0000-4000-8000-000000000001";
const COMBO = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const LEG_A = "33333333-3333-4333-8333-333333333333";
const LEG_B = "44444444-4444-4444-8444-444444444444";
const KEY = "55555555-5555-4555-8555-555555555555";

const state = vi.hoisted(() => ({
  user: null as null | { id: string },
  rateAllowed: true,
  rateBuckets: [] as string[],
  rpc: [] as { name: string; args: Record<string, unknown> }[],
  rpcResult: {} as Record<string, unknown>,
  comboLegs: [] as { fixture_id: number }[],
  afterWork: [] as Promise<unknown>[],
  executed: [] as unknown[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn(async () => state.user),
  requireUser: vi.fn(async () => {
    if (!state.user) throw new Error("NEXT_REDIRECT");
    return state.user;
  }),
}));
vi.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimit: vi.fn(async (checks: [string, string][]) => {
    state.rateBuckets.push(...checks.map(([name]) => name));
    return state.rateAllowed ? { allowed: true } : { allowed: false, retryAfter: 120, message: "Trop de tentatives." };
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      state.rpc.push({ name, args });
      return { data: state.rpcResult[name] ?? null, error: null };
    }),
    from: vi.fn(() => {
      const query = { select: () => query, eq: () => Promise.resolve({ data: state.comboLegs, error: null }) };
      return query;
    }),
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (original) => {
  const actual = await original<typeof import("next/server")>();
  return {
    ...actual,
    after: (work: () => Promise<unknown>) => {
      state.afterWork.push(work());
    },
  };
});
vi.mock("@/lib/combos/generate", () => ({
  executeComboVersion: vi.fn(async (start: { version_id: string }, emit: (event: ComboEvent) => void) => {
    state.executed.push(start);
    emit({ type: "version", versionId: start.version_id, legs: [] });
    emit({ type: "leg_started", legId: LEG_A, fixtureId: 1 });
    emit({ type: "leg_failed", legId: LEG_A, fixtureId: 1, refunded: 6, message: "Délai dépassé." });
    emit({ type: "done", status: "partial", creditsRefunded: 6, latencyMs: 10 });
  }),
}));

beforeEach(() => {
  state.user = { id: USER };
  state.rateAllowed = true;
  state.rateBuckets = [];
  state.rpc = [];
  state.rpcResult = {};
  state.comboLegs = [{ fixture_id: 1 }, { fixture_id: 2 }];
  state.afterWork = [];
  state.executed = [];
});

const startOk = {
  ok: true,
  existing: false,
  version_id: VERSION,
  version_no: 1,
  credits: 12,
  legs: [
    { id: LEG_A, fixture_id: 1, mode: "prematch", status: "pending", reason: null, forced_market: null, ai_level: "essential", credits: 6 },
    { id: LEG_B, fixture_id: 2, mode: null, status: "excluded", reason: "FINISHED", forced_market: null, ai_level: null, credits: 0 },
  ],
};

describe("schémas des réponses SQL", () => {
  it("lit un démarrage, une reprise et un refus", () => {
    const started = parseStart(startOk);
    expect(started.ok && !started.result.existing && started.result.legs[1].mode).toBe("prematch");
    const resumed = parseStart({ ok: true, existing: true, version_id: VERSION, credits: 12, status: "running" });
    expect(resumed.ok && resumed.result.existing).toBe(true);
    expect(parseStart({ ok: false, code: "PRICE_CHANGED", message: "Le coût a changé." })).toMatchObject({ ok: false, code: "PRICE_CHANGED" });
  });

  it("réponse inattendue = indisponible, jamais d'exception", () => {
    expect(parseRefusal(null)).toMatchObject({ code: "UNAVAILABLE" });
    expect(parseStart({ ok: true })).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    expect(parseQuote("x")).toMatchObject({ ok: false, code: "UNAVAILABLE" });
  });

  it("devis accepté avec solde, refus avec offre", () => {
    const quote = parseQuote({
      ok: true,
      kind: "full",
      legs: [{ fixture_id: 1, mode: "prematch", status: "pending", credits: 6, via: "pack" }],
      subtotal: 6,
      discount_pct: 0,
      total: 6,
      credits: 6,
      via: "pack",
      balance: { pack_credits: 18, subscription: null },
    });
    expect(quote.ok && quote.quote.credits).toBe(6);
    const refused = parseQuote({ ok: false, code: "QUOTA_EXHAUSTED", message: "Crédits insuffisants.", offer: "buy_pack", balance: { pack_credits: 3, subscription: null }, total: 21 });
    expect(refused).toMatchObject({ ok: false, offer: "buy_pack", total: 21, balance: { pack_credits: 3 } });
    expect(parseQuote({ ok: false, code: "X", message: "m", offer: "gratuit" })).toMatchObject({ offer: undefined });
  });

  it("codes HTTP des refus", () => {
    expect(refusalHttpStatus("PRICE_CHANGED")).toBe(409);
    expect(refusalHttpStatus("QUOTA_EXHAUSTED")).toBe(402);
    expect(refusalHttpStatus("DAILY_LIMIT")).toBe(402);
    expect(refusalHttpStatus("COOLDOWN")).toBe(429);
    expect(refusalHttpStatus("NOT_FOUND")).toBe(404);
    expect(refusalHttpStatus("MIN_LEGS")).toBe(422);
  });
});

describe("flux SSE", () => {
  it("encode puis relit des événements, même découpés", () => {
    const a: ComboEvent = { type: "leg_started", legId: LEG_A, fixtureId: 1 };
    const b: ComboEvent = { type: "done", status: "succeeded", creditsRefunded: 0, latencyMs: 5 };
    const text = `: ok\n\n${sseChunk(a)}${sseChunk(b)}`;
    const cut = text.length - 7;
    const first = parseSseBuffer(text.slice(0, cut));
    expect(first.events).toEqual([a]);
    const second = parseSseBuffer(first.rest + text.slice(cut));
    expect(second.events).toEqual([b]);
    expect(second.rest).toBe("");
  });

  it("un envoi après fermeture ou annulation ne lève rien", async () => {
    const channel = createSseChannel(0);
    const reader = channel.stream.getReader();
    channel.send({ type: "leg_started", legId: LEG_A, fixtureId: 1 });
    await reader.cancel();
    expect(channel.cancelled).toBe(true);
    expect(() => channel.send({ type: "done", status: "succeeded", creditsRefunded: 0, latencyMs: 1 })).not.toThrow();
    expect(() => channel.close()).not.toThrow();
  });
});

async function readAll(response: Response): Promise<ComboEvent[]> {
  const text = await response.text();
  return parseSseBuffer(text).events;
}

async function post(body: unknown, id = COMBO) {
  const { POST } = await import("@/app/api/combos/[id]/generate/route");
  const request = new Request(`http://localhost/api/combos/${id}/generate`, { method: "POST", body: JSON.stringify(body) });
  return POST(request, { params: Promise.resolve({ id }) } as never);
}

describe("POST /api/combos/[id]/generate", () => {
  it("visiteur : 401 sans aucun appel", async () => {
    state.user = null;
    const response = await post({ idempotencyKey: KEY, expectedCredits: 12 });
    expect(response.status).toBe(401);
    expect(state.rpc).toEqual([]);
  });

  it("corps invalide ou prix négatif : 400 sans débit", async () => {
    for (const body of [{}, { idempotencyKey: "x", expectedCredits: 12 }, { idempotencyKey: KEY, expectedCredits: -1 }, { idempotencyKey: KEY, expectedCredits: 1.5 }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post({ idempotencyKey: KEY, expectedCredits: 12 }, "pas-un-uuid")).status).toBe(400);
    expect(state.rpc).toEqual([]);
  });

  it("limite atteinte : 429 avant tout débit ; régénération comptée à part", async () => {
    state.rateAllowed = false;
    const response = await post({ fixtureIds: [1], idempotencyKey: KEY, expectedCredits: 3 });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(state.rateBuckets).toEqual(["combo_regen_user"]);
    expect(state.rpc).toEqual([]);
  });

  it("transmet uniquement identifiants et montant confirmé ; combiné entier = tous ses matchs", async () => {
    state.rpcResult.start_combo_version = startOk;
    await post({ idempotencyKey: KEY, expectedCredits: 12 });
    expect(state.rateBuckets).toEqual(["combo_generate_user"]);
    expect(state.rpc).toEqual([
      { name: "start_combo_version", args: { p_combo_id: COMBO, p_fixture_ids: [1, 2], p_idempotency_key: KEY, p_expected_credits: 12 } },
    ]);
  });

  it("refus SQL (prix changé, quota) : réponse JSON, moteur jamais lancé", async () => {
    state.rpcResult.start_combo_version = { ok: false, code: "PRICE_CHANGED", message: "Le coût a changé." };
    const changed = await post({ idempotencyKey: KEY, expectedCredits: 5 });
    expect(changed.status).toBe(409);
    state.rpcResult.start_combo_version = { ok: false, code: "QUOTA_EXHAUSTED", message: "Crédits insuffisants.", offer: "buy_pack" };
    const quota = await post({ idempotencyKey: KEY, expectedCredits: 12 });
    expect(quota.status).toBe(402);
    expect(await quota.json()).toMatchObject({ offer: "buy_pack" });
    expect(state.executed).toEqual([]);
  });

  it("même clé (double clic) : reprise de la version, rien n'est relancé", async () => {
    state.rpcResult.start_combo_version = { ok: true, existing: true, version_id: VERSION, credits: 12, status: "running" };
    const response = await post({ idempotencyKey: KEY, expectedCredits: 12 });
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await readAll(response)).toEqual([{ type: "resume", versionId: VERSION, status: "running" }]);
    expect(state.executed).toEqual([]);
  });

  it("nouvelle version : flux progressif jusqu'à « done », travail gardé en vie par after()", async () => {
    state.rpcResult.start_combo_version = startOk;
    const response = await post({ idempotencyKey: KEY, expectedCredits: 12 });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const events = await readAll(response);
    expect(events.map((e) => e.type)).toEqual(["version", "leg_started", "leg_failed", "done"]);
    expect(state.afterWork).toHaveLength(1);
    expect(state.executed).toHaveLength(1);
  });
});

describe("Server Actions du Combiné", () => {
  it("visiteur : refus avant tout accès", async () => {
    state.user = null;
    const actions = await import("./actions");
    await expect(actions.createComboAction("Mon combiné", [1, 2])).rejects.toThrow("NEXT_REDIRECT");
    await expect(actions.getComboQuoteAction(COMBO)).rejects.toThrow("NEXT_REDIRECT");
    expect(state.rpc).toEqual([]);
  });

  it("entrées invalides refusées sans appel SQL", async () => {
    const actions = await import("./actions");
    expect(await actions.addComboLegAction("x", 1)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await actions.addComboLegAction(COMBO, -4)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await actions.setForcedMarketAction(COMBO, 1, "COMBO")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await actions.setForcedMarketAction(COMBO, 1, "'; drop table")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await actions.createComboAction("x", [1, 2, 3, 4, 5, 6, 7, 8, 9])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(state.rpc).toEqual([]);
  });

  it("création + matchs du panier : identifiants seulement, doublons retirés", async () => {
    state.rpcResult.create_combo = { ok: true, combo_id: COMBO };
    state.rpcResult.add_combo_leg = { ok: true, legs: 1 };
    const actions = await import("./actions");
    expect(await actions.createComboAction(" Samedi ", [7, 7, 9])).toEqual({ ok: true, comboId: COMBO });
    expect(state.rpc).toEqual([
      { name: "create_combo", args: { p_title: "Samedi" } },
      { name: "add_combo_leg", args: { p_combo_id: COMBO, p_fixture_id: 7 } },
      { name: "add_combo_leg", args: { p_combo_id: COMBO, p_fixture_id: 9 } },
    ]);
  });

  it("marché imposé ou retour au choix de l'IA ; refus SQL relayé", async () => {
    state.rpcResult.set_combo_leg_market = { ok: true };
    const actions = await import("./actions");
    expect(await actions.setForcedMarketAction(COMBO, 1, "BTTS")).toEqual({ ok: true, comboId: COMBO });
    expect(await actions.setForcedMarketAction(COMBO, 1, null)).toEqual({ ok: true, comboId: COMBO });
    expect(state.rpc.map((c) => c.args.p_market)).toEqual(["BTTS", ""]);
    state.rpcResult.add_combo_leg = { ok: false, code: "LEG_FINISHED", message: "Match terminé." };
    expect(await actions.addComboLegAction(COMBO, 1)).toEqual({ ok: false, code: "LEG_FINISHED", message: "Match terminé." });
  });

  it("limite de gestion atteinte", async () => {
    state.rateAllowed = false;
    const actions = await import("./actions");
    expect(await actions.archiveComboAction(COMBO)).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(state.rpc).toEqual([]);
  });

  it("devis : aucun prix reçu du navigateur", async () => {
    state.rpcResult.get_combo_quote = { ok: false, code: "DAILY_LIMIT", message: "Limite atteinte.", offer: "pay_with_credits" };
    const actions = await import("./actions");
    expect(await actions.getComboQuoteAction(COMBO, [3, 3])).toMatchObject({ ok: false, code: "DAILY_LIMIT", offer: "pay_with_credits" });
    expect(state.rpc).toEqual([{ name: "get_combo_quote", args: { p_combo_id: COMBO, p_fixture_ids: [3] } }]);
  });
});
