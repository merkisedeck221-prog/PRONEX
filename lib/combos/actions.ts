"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { PREMATCH_COMBO_MARKETS } from "./markets";
import { comboIdSchema, fixtureIdSchema, parseQuote, parseRefusal, type QuoteResult } from "./schemas";

/**
 * Server Actions du Combiné. Elles ne reçoivent QUE des identifiants (combiné, match,
 * code de marché) : jamais de prix, de contenu ni d'identifiant d'utilisateur. Toutes
 * les règles (propriétaire, limites, matchs terminés, marchés autorisés, prix) sont
 * appliquées par les fonctions SQL `auth.uid()`.
 */

export type ComboActionResult = { ok: true; comboId?: string } | { ok: false; code: string; message: string; comboId?: string };

const titleSchema = z.string().trim().max(60).optional();
/** Marché imposé : seulement ceux que le moteur sait produire et résoudre (pas le COMBO d'un même match). */
const marketSchema = z
  .string()
  .refine((code) => Object.hasOwn(PREMATCH_COMBO_MARKETS, code), "Marché non disponible dans le Combiné.")
  .nullable();
const fixtureIdsSchema = z.array(fixtureIdSchema).max(8, "8 matchs au maximum.");

async function guard(): Promise<{ ok: false; code: string; message: string } | null> {
  const user = await requireUser();
  const limit = await enforceRateLimit([["combo_manage_user", user.id]]);
  return limit.allowed ? null : { ok: false, code: "RATE_LIMITED", message: limit.message };
}

function refusal(data: unknown, error: { message: string } | null): { ok: false; code: string; message: string } | null {
  if (error) {
    console.error("[combo] action :", error.message);
    return { ok: false, code: "UNAVAILABLE", message: "Le Combiné est momentanément indisponible." };
  }
  if (z.object({ ok: z.literal(true) }).safeParse(data).success) return null;
  const parsed = parseRefusal(data);
  return { ok: false, code: parsed.code, message: parsed.message };
}

/** Nouveau combiné, éventuellement rempli avec les matchs du panier (le premier refus arrête l'ajout). */
export async function createComboAction(title: unknown, fixtureIds: unknown = []): Promise<ComboActionResult> {
  const blocked = await guard();
  if (blocked) return blocked;
  const t = titleSchema.safeParse(title ?? undefined);
  const ids = fixtureIdsSchema.safeParse(Array.isArray(fixtureIds) ? [...new Set(fixtureIds)] : fixtureIds);
  if (!t.success || !ids.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_combo", { p_title: t.data || undefined });
  const refused = refusal(data, error);
  if (refused) return refused;
  const comboId = z.object({ combo_id: z.uuid() }).parse(data).combo_id;

  for (const fixtureId of ids.data) {
    const added = await supabase.rpc("add_combo_leg", { p_combo_id: comboId, p_fixture_id: fixtureId });
    const addRefused = refusal(added.data, added.error);
    if (addRefused) {
      revalidatePath("/combines");
      return { ...addRefused, comboId, message: `Combiné créé, mais un match n'a pas pu être ajouté : ${addRefused.message}` };
    }
  }
  revalidatePath("/combines");
  return { ok: true, comboId };
}

export async function addComboLegAction(comboId: unknown, fixtureId: unknown, forcedMarket: unknown = null): Promise<ComboActionResult> {
  const blocked = await guard();
  if (blocked) return blocked;
  const c = comboIdSchema.safeParse(comboId);
  const f = fixtureIdSchema.safeParse(fixtureId);
  const m = marketSchema.safeParse(forcedMarket ?? null);
  if (!c.success || !f.success || !m.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_combo_leg", { p_combo_id: c.data, p_fixture_id: f.data, p_forced_market: m.data ?? undefined });
  const refused = refusal(data, error);
  if (refused) return refused;
  revalidatePath(`/combines/${c.data}`);
  return { ok: true, comboId: c.data };
}

export async function removeComboLegAction(comboId: unknown, fixtureId: unknown): Promise<ComboActionResult> {
  const blocked = await guard();
  if (blocked) return blocked;
  const c = comboIdSchema.safeParse(comboId);
  const f = fixtureIdSchema.safeParse(fixtureId);
  if (!c.success || !f.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_combo_leg", { p_combo_id: c.data, p_fixture_id: f.data });
  const refused = refusal(data, error);
  if (refused) return refused;
  revalidatePath(`/combines/${c.data}`);
  return { ok: true, comboId: c.data };
}

/** Marché imposé sur un match (null = l'IA choisit). Vérifié en SQL : marché actif, autorisé au Combiné. */
export async function setForcedMarketAction(comboId: unknown, fixtureId: unknown, market: unknown): Promise<ComboActionResult> {
  const blocked = await guard();
  if (blocked) return blocked;
  const c = comboIdSchema.safeParse(comboId);
  const f = fixtureIdSchema.safeParse(fixtureId);
  const m = marketSchema.safeParse(market ?? null);
  if (!c.success || !f.success || !m.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  // Chaîne vide = retour au choix de l'IA (le SQL traite '' comme null).
  const { data, error } = await supabase.rpc("set_combo_leg_market", { p_combo_id: c.data, p_fixture_id: f.data, p_market: m.data ?? "" });
  const refused = refusal(data, error);
  if (refused) return refused;
  revalidatePath(`/combines/${c.data}`);
  return { ok: true, comboId: c.data };
}

export async function archiveComboAction(comboId: unknown): Promise<ComboActionResult> {
  const blocked = await guard();
  if (blocked) return blocked;
  const c = comboIdSchema.safeParse(comboId);
  if (!c.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("archive_combo", { p_combo_id: c.data });
  const refused = refusal(data, error);
  if (refused) return refused;
  revalidatePath("/combines");
  return { ok: true, comboId: c.data };
}

/**
 * Devis exact AVANT confirmation : coût, mode de paiement, solde, et refus détaillé
 * avec l'offre adaptée (payer en crédits, acheter un pack, passer au niveau supérieur).
 * Aucun débit. Le montant affiché est renvoyé tel quel à la génération, qui le revérifie.
 */
export async function getComboQuoteAction(comboId: unknown, fixtureIds: unknown = null): Promise<QuoteResult> {
  await requireUser();
  const c = comboIdSchema.safeParse(comboId);
  const ids = fixtureIdsSchema.min(1).nullable().safeParse(Array.isArray(fixtureIds) ? [...new Set(fixtureIds)] : fixtureIds);
  if (!c.success || !ids.success) return { ok: false, code: "INVALID_INPUT", message: "Demande invalide." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_combo_quote", { p_combo_id: c.data, p_fixture_ids: ids.data ?? undefined });
  if (error) {
    console.error("[combo] devis :", error.message);
    return { ok: false, code: "UNAVAILABLE", message: "Le Combiné est momentanément indisponible." };
  }
  return parseQuote(data);
}
