import "server-only";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { getServerEnvKeys } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_LIMITS, type RateLimitName, rateLimitMessage } from "./rate-limit-rules";

/**
 * Limitation des tentatives côté serveur (audit E2, 30/11/2026).
 *
 * Supabase Auth limite déjà par adresse IP, mais les appels partent du serveur
 * Vercel : il ne voit donc pas l'IP du visiteur. Les Server Actions sensibles
 * appellent `enforceRateLimit()` AVANT de contacter Supabase Auth. Les clés
 * (IP, e-mail, identifiant) sont réduites à une empreinte HMAC : rien n'est
 * stocké en clair. En cas de panne de la base, la tentative est autorisée
 * (journalisée) pour ne pas bloquer tous les comptes.
 */

const resultSchema = z.object({ allowed: z.boolean(), remaining: z.number(), retry_after: z.number() });

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfter: number; message: string };

/** IP du visiteur : en-tête posé par Vercel (non falsifiable derrière son proxy). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return h.get("x-real-ip")?.trim() || forwarded || "unknown";
}

function fingerprint(bucket: string, value: string): string {
  const { SUPABASE_SERVICE_ROLE_KEY } = getServerEnvKeys(["SUPABASE_SERVICE_ROLE_KEY"]);
  return createHmac("sha256", `rate-limit:${SUPABASE_SERVICE_ROLE_KEY}`)
    .update(`${bucket}\n${value.trim().toLowerCase()}`)
    .digest("hex");
}

async function hit(name: RateLimitName, value: string): Promise<RateLimitResult> {
  const rule = RATE_LIMITS[name];
  try {
    const { data, error } = await createAdminClient().rpc("check_rate_limit", {
      p_bucket: name,
      p_key_hash: fingerprint(name, value),
      p_max: rule.max,
      p_window_seconds: rule.windowSeconds,
    });
    const parsed = resultSchema.safeParse(data);
    if (error || !parsed.success) {
      console.error("[rate-limit]", name, error?.message ?? "réponse invalide");
      return { allowed: true };
    }
    if (parsed.data.allowed) return { allowed: true };
    return { allowed: false, retryAfter: parsed.data.retry_after, message: rateLimitMessage(parsed.data.retry_after) };
  } catch (error) {
    console.error("[rate-limit]", name, error instanceof Error ? error.message : error);
    return { allowed: true };
  }
}

/**
 * Compte une tentative pour chaque clé fournie ; refusée si UNE des limites est
 * dépassée. Exemple : `enforceRateLimit([["signin_ip", ip], ["signin_email", email]])`.
 */
export async function enforceRateLimit(checks: readonly (readonly [RateLimitName, string])[]): Promise<RateLimitResult> {
  const results = await Promise.all(checks.map(([name, value]) => hit(name, value)));
  const refused = results.filter((result): result is Extract<RateLimitResult, { allowed: false }> => !result.allowed);
  if (refused.length === 0) return { allowed: true };
  const retryAfter = Math.max(...refused.map((result) => result.retryAfter));
  return { allowed: false, retryAfter, message: rateLimitMessage(retryAfter) };
}
