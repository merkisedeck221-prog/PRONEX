"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { PLAN_CODES } from "@/lib/subscriptions/levels";
import { createClient } from "@/lib/supabase/server";
import { logAdminAction } from "../audit";
import { failure, success, type AdminActionState } from "../result";

const PATH = "/admin/abonnements";

const planSchema = z.object({
  code: z.enum(PLAN_CODES),
  name: z.string().trim().min(2, "Nom trop court.").max(40),
  price_xof: z.coerce.number().int().min(1, "Prix en XOF positif.").max(10_000_000),
  // Vide = illimité (formule sans quota mensuel).
  monthly_quota: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().min(1).max(100_000).nullable()),
  daily_unlock_limit: z.coerce.number().int().min(1, "Au moins 1 par jour.").max(1000),
  is_active: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

/**
 * Réglage d'une formule (prix, quota, limite quotidienne, activation). Les
 * abonnements DÉJÀ achetés gardent leurs conditions (figées à l'achat) ; les
 * catégories et le niveau d'analyse d'une formule ne se changent pas ici.
 */
export async function savePlanAction(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  await requireAdmin();
  const input = planSchema.safeParse(Object.fromEntries(formData));
  if (!input.success) return failure(input.error.issues[0]?.message ?? "Formule invalide.");
  const { code, ...values } = input.data;
  const supabase = await createClient();
  const { data: before } = await supabase.from("subscription_plans").select("*").eq("code", code).maybeSingle();
  if (!before) return failure("Formule introuvable.");
  const { error } = await supabase.from("subscription_plans").update(values).eq("code", code);
  if (error) return failure(error.message);
  await logAdminAction(supabase, { action: "update_subscription_plan", entity: "subscription_plans", entityId: code, before, after: values });
  revalidatePath(PATH);
  return success("Formule enregistrée. Les abonnements en cours gardent leurs conditions.");
}

const grantSchema = z.object({
  email: z.email("Adresse e-mail invalide.").trim().toLowerCase(),
  plan_code: z.enum(PLAN_CODES),
  reason: z.string().trim().min(3, "Un motif est obligatoire.").max(500),
});

/** Attribution d'un abonnement sans paiement (essai, geste commercial) : journalisée en base. */
export async function grantSubscriptionAction(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  await requireAdmin();
  const input = grantSchema.safeParse(Object.fromEntries(formData));
  if (!input.success) return failure(input.error.issues[0]?.message ?? "Demande invalide.");
  const supabase = await createClient();
  const { data: list, error: listError } = await supabase.rpc("admin_list_users", {
    p_search: input.data.email,
    p_status: "all",
    p_sort: "recent",
    p_limit: 5,
    p_offset: 0,
  });
  if (listError) return failure("Recherche de l'utilisateur impossible.");
  const rows = ((list as { rows?: { id: string; email: string }[] } | null)?.rows ?? []).filter(
    (row) => row.email?.toLowerCase() === input.data.email,
  );
  if (rows.length !== 1) return failure("Aucun compte ne correspond exactement à cette adresse.");
  const { data, error } = await supabase.rpc("admin_grant_subscription", {
    p_user_id: rows[0].id,
    p_plan_code: input.data.plan_code,
    p_reason: input.data.reason,
  });
  const result = data as { ok?: boolean; message?: string } | null;
  if (error || !result?.ok) return failure(result?.message ?? "Attribution impossible.");
  revalidatePath(PATH);
  return success("Abonnement attribué (il commence à la fin de l'abonnement en cours, s'il y en a un).");
}
