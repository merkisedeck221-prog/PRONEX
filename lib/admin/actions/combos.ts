"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { comboSettingsSchema, toComboSettingsRow } from "../combo-settings";
import { logAdminAction } from "../audit";
import { failure, success, type AdminActionState } from "../result";

/** Réglages du Combiné (prix, limites, délais, cache, activation) : RLS admin + journal d'audit. */
export async function saveComboSettingsAction(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  await requireAdmin();
  const input = comboSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!input.success) return failure(input.error.issues[0]?.message ?? "Réglages invalides.");
  const values = toComboSettingsRow(input.data);
  const supabase = await createClient();
  const { data: before } = await supabase.from("combo_settings").select("*").eq("id", true).maybeSingle();
  if (!before) return failure("Réglages introuvables.");
  const { error } = await supabase.from("combo_settings").update(values).eq("id", true);
  if (error) return failure(error.message);
  await logAdminAction(supabase, { action: "update_combo_settings", entity: "combo_settings", entityId: "1", before, after: values });
  revalidatePath("/admin/ia");
  revalidatePath("/admin/tarifs");
  revalidatePath("/combines");
  return success("Réglages du Combiné enregistrés. Les combinés déjà payés gardent leur prix.");
}
