"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { generateLiveLines } from "./generate";

/**
 * Server Actions du module Live. Elles ne reçoivent QUE des identifiants
 * (matchs, coupon, ligne) : jamais de prix, de score ni de probabilité.
 * Le prix est lu en base (get_live_quote puis save_live_lines).
 */

export type LiveActionResult = { ok: true; couponId: string; creditsSpent: number } | { ok: false; message: string };

const fixtureIdsSchema = z.array(z.number().int().positive()).min(1, "Choisissez au moins un match.").max(10, "10 matchs au maximum.");
const uuidSchema = z.uuid();

async function quote(lines: number): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_live_quote", { p_lines: lines });
  const parsed = z.object({ ok: z.boolean(), message: z.string().optional() }).safeParse(data);
  if (error || !parsed.success) return "Le générateur est momentanément indisponible.";
  return parsed.data.ok ? null : (parsed.data.message ?? "Crédits insuffisants.");
}

/** Nouveau coupon : une ligne par match choisi. */
export async function generateLiveCouponAction(fixtureIds: unknown): Promise<LiveActionResult> {
  const user = await requireUser();
  const ids = fixtureIdsSchema.safeParse(Array.isArray(fixtureIds) ? [...new Set(fixtureIds)] : fixtureIds);
  if (!ids.success) return { ok: false, message: ids.error.issues[0]?.message ?? "Sélection invalide." };

  const limit = await enforceRateLimit([["live_generate_user", user.id]]);
  if (!limit.allowed) return { ok: false, message: limit.message };
  // Devis AVANT tout appel API ou IA : aucun coût si l'utilisateur ne peut pas payer.
  const refusal = await quote(ids.data.length);
  if (refusal) return { ok: false, message: refusal };

  const result = await generateLiveLines({ userId: user.id, fixtureIds: ids.data, couponId: null, replaceLineId: null });
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath("/live/coupons");
  return result;
}

/** Régénère une ligne de son coupon sur l'état actuel du match (nouvelle ligne payée, l'ancienne reste dans l'historique). */
export async function regenerateLiveLineAction(lineId: unknown): Promise<LiveActionResult> {
  const user = await requireUser();
  const id = uuidSchema.safeParse(lineId);
  if (!id.success) return { ok: false, message: "Ligne invalide." };

  const supabase = await createClient();
  // RLS : seule une ligne de l'utilisateur est lisible.
  const { data: line } = await supabase
    .from("live_coupon_lines")
    .select("id, coupon_id, fixture_id, status")
    .eq("id", id.data)
    .maybeSingle();
  if (!line || line.status !== "active") return { ok: false, message: "Ligne introuvable." };

  const limit = await enforceRateLimit([["live_generate_user", user.id]]);
  if (!limit.allowed) return { ok: false, message: limit.message };
  const refusal = await quote(1);
  if (refusal) return { ok: false, message: refusal };

  const result = await generateLiveLines({
    userId: user.id,
    fixtureIds: [line.fixture_id],
    couponId: line.coupon_id,
    replaceLineId: line.id,
  });
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath(`/live/coupons/${line.coupon_id}`);
  return result;
}

/** Retire une ligne du coupon (déjà générée : non remboursée, reste dans l'historique). */
export async function removeLiveLineAction(lineId: unknown): Promise<{ ok: boolean; message?: string }> {
  await requireUser();
  const id = uuidSchema.safeParse(lineId);
  if (!id.success) return { ok: false, message: "Ligne invalide." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_live_line", { p_line_id: id.data });
  const parsed = z.object({ ok: z.boolean(), message: z.string().optional() }).safeParse(data);
  if (error || !parsed.success) return { ok: false, message: "Action impossible pour le moment." };
  return parsed.data.ok ? { ok: true } : { ok: false, message: parsed.data.message };
}
