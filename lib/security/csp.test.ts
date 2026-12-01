import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, createNonce, supabaseOrigin } from "./csp";

const base = { nonce: "abcdefghijklmnopqrstuv==", supabaseUrl: "https://abc123.supabase.co", dev: false, toolbar: false };

describe("CSP à nonce (audit M3)", () => {
  it("scripts : nonce + strict-dynamic, jamais 'unsafe-inline' ni 'unsafe-eval' en production", () => {
    const csp = buildContentSecurityPolicy(base);
    const script = csp.split("; ").find((d) => d.startsWith("script-src "));
    expect(script).toBe("script-src 'self' 'nonce-abcdefghijklmnopqrstuv==' 'strict-dynamic'");
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("connect-src 'self' https://abc123.supabase.co wss://abc123.supabase.co");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("vercel.live");
  });

  it("développement et prévisualisation", () => {
    expect(buildContentSecurityPolicy({ ...base, dev: true })).toContain("'unsafe-eval'");
    expect(buildContentSecurityPolicy({ ...base, toolbar: true })).toContain("https://vercel.live");
  });

  it("nonce invalide refusé, origine Supabase douteuse remplacée", () => {
    expect(() => buildContentSecurityPolicy({ ...base, nonce: "x'; script-src *" })).toThrow();
    expect(supabaseOrigin("https://evil.com")).toBe("https://*.supabase.co");
  });

  it("nonce aléatoire de 128 bits", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });
});
