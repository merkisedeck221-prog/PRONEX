/**
 * Politique de sécurité du contenu (audit M3, 30/11/2026) : un NONCE aléatoire
 * par requête, posé par proxy.ts. Seuls les scripts portant ce nonce (scripts de
 * Next.js, script du thème) et ceux qu'ils chargent ('strict-dynamic') peuvent
 * s'exécuter : un script injecté (XSS) est bloqué, plus de 'unsafe-inline'.
 * Les styles gardent 'unsafe-inline' (attributs style de React, polices) : un
 * style injecté ne peut pas exécuter de code.
 * Module PUR (testé) : aucun accès à process.env ici.
 */

export const NONCE_HEADER = "x-nonce";

/**
 * Exécuté avant les scripts de l'application : Zod lit cette configuration
 * globale et n'essaie plus « new Function » (sa détection de l'évaluation
 * déclencherait un signalement CSP 'unsafe-eval', bien qu'il s'en passe).
 */
export const ZOD_JITLESS_SCRIPT =
  "globalThis.__zod_globalConfig=Object.assign(globalThis.__zod_globalConfig||{},{jitless:true});";

export type CspOptions = {
  nonce: string;
  supabaseUrl: string | undefined;
  /** Développement : 'unsafe-eval' (React) et pas d'upgrade-insecure-requests. */
  dev: boolean;
  /** Barre d'outils Vercel des prévisualisations (jamais en production). */
  toolbar: boolean;
};

export function supabaseOrigin(url: string | undefined): string {
  const clean = (url ?? "").replace(/\/$/, "");
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(clean) ? clean : "https://*.supabase.co";
}

export function buildContentSecurityPolicy({ nonce, supabaseUrl, dev, toolbar }: CspOptions): string {
  if (!/^[A-Za-z0-9+/=_-]{16,}$/.test(nonce)) throw new Error("Nonce CSP invalide.");
  const supabase = supabaseOrigin(supabaseUrl);
  const vercel = toolbar ? { src: " https://vercel.live", connect: " https://vercel.live wss://ws-us3.pusher.com", img: " https://vercel.com https://vercel.live" } : null;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}${vercel?.src ?? ""}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://media.api-sports.io${vercel?.img ?? ""}`,
    `font-src 'self' data:${vercel?.src ?? ""}`,
    `connect-src 'self' ${supabase} ${supabase.replace("https://", "wss://")}${vercel?.connect ?? ""}`,
    `frame-src 'self'${vercel?.src ?? ""}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** Nonce de 128 bits, encodé en base64 (Web Crypto : fonctionne dans le proxy). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
