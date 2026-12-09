import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Vérifications de session côté serveur (performance du 09/12/2026) :
 * getClaims() (signature vérifiée localement) remplace getUser(), et requireAdmin()
 * lance le profil et is_admin() en parallèle. Le comportement d'accès ne change pas.
 */

const state = vi.hoisted(() => ({
  claims: null as Record<string, unknown> | null,
  claimsError: null as Error | null,
  profile: null as Record<string, unknown> | null,
  isAdmin: false as boolean,
  isAdminError: null as Error | null,
  aal: { currentLevel: "aal1", nextLevel: "aal1" } as { currentLevel: string; nextLevel: string },
  calls: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ "x-pathname": "/admin/ia" })) }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getClaims: vi.fn(async () => {
        state.calls.push("getClaims");
        return { data: state.claims ? { claims: state.claims } : null, error: state.claimsError };
      }),
      getUser: vi.fn(async () => {
        state.calls.push("getUser");
        return { data: { user: null }, error: new Error("ne doit plus être appelé") };
      }),
      mfa: { getAuthenticatorAssuranceLevel: vi.fn(async () => ({ data: state.aal, error: null })) },
    },
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            state.calls.push("profile");
            return { data: state.profile, error: state.profile ? null : new Error("absent") };
          },
        }),
      }),
    })),
    rpc: vi.fn(async (name: string) => {
      state.calls.push(name);
      return { data: state.isAdmin, error: state.isAdminError };
    }),
  })),
}));

const { getCurrentUser, requireAdmin, requireUser } = await import("./session");

const USER_ID = "11111111-1111-4111-8111-111111111111";
const profile = (over: Record<string, unknown> = {}) => ({ id: USER_ID, role: "user", is_banned: false, display_name: "A", ...over });

beforeEach(() => {
  state.claims = { sub: USER_ID, email: "a@example.com", role: "authenticated", aal: "aal1" };
  state.claimsError = null;
  state.profile = profile();
  state.isAdmin = false;
  state.isAdminError = null;
  state.aal = { currentLevel: "aal1", nextLevel: "aal1" };
  state.calls = [];
});

describe("getCurrentUser (getClaims)", () => {
  it("utilisateur et profil lus sans appel à Supabase Auth (getUser)", async () => {
    const user = await getCurrentUser();
    expect(user).toMatchObject({ id: USER_ID, email: "a@example.com", profile: { role: "user" } });
    expect(state.calls).toEqual(["getClaims", "profile"]);
  });

  it("jeton refusé (signature, expiration) : aucune session, aucun accès au profil", async () => {
    state.claims = null;
    state.claimsError = new Error("Invalid JWT signature");
    expect(await getCurrentUser()).toBeNull();
    expect(state.calls).toEqual(["getClaims"]);
  });

  it("jeton anonyme (rôle autre que authenticated) : aucune session", async () => {
    state.claims = { sub: USER_ID, role: "anon" };
    expect(await getCurrentUser()).toBeNull();
  });

  it("compte supprimé (profil absent) : aucune session", async () => {
    state.profile = null;
    expect(await getCurrentUser()).toBeNull();
  });

  it("requireUser : sans session, redirection vers la connexion", async () => {
    state.claims = null;
    await expect(requireUser()).rejects.toThrow(/REDIRECT \/connexion/);
  });
});

describe("requireAdmin (profil et is_admin en parallèle)", () => {
  it("admin validé par is_admin() : accès", async () => {
    state.profile = profile({ role: "admin" });
    state.isAdmin = true;
    await expect(requireAdmin()).resolves.toMatchObject({ id: USER_ID });
    expect(state.calls).toContain("is_admin");
    expect(state.calls).not.toContain("getUser");
  });

  it("simple utilisateur : 404, même si is_admin répondait vrai", async () => {
    state.isAdmin = true;
    await expect(requireAdmin()).rejects.toThrow("NOT_FOUND");
  });

  it("admin suspendu : 404", async () => {
    state.profile = profile({ role: "admin", is_banned: true });
    await expect(requireAdmin()).rejects.toThrow("NOT_FOUND");
  });

  it("admin sans double authentification validée : vers /securite-admin", async () => {
    state.profile = profile({ role: "admin" });
    state.aal = { currentLevel: "aal1", nextLevel: "aal2" };
    await expect(requireAdmin()).rejects.toThrow(/REDIRECT \/securite-admin\?next=%2Fadmin%2Fia/);
  });

  it("admin en aal2 mais is_admin() refuse (ou erreur) : 404", async () => {
    state.profile = profile({ role: "admin" });
    state.aal = { currentLevel: "aal2", nextLevel: "aal2" };
    state.isAdminError = new Error("boom");
    await expect(requireAdmin()).rejects.toThrow("NOT_FOUND");
  });

  it("sans session : 404", async () => {
    state.claims = null;
    await expect(requireAdmin()).rejects.toThrow("NOT_FOUND");
  });
});
