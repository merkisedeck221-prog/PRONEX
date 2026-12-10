import "server-only";

import { createClient } from "@/lib/supabase/server";
import { freeTopupTermsSchema, type FreeTopupTerms } from "./free-topup";
import { planSchema, subscriptionSchema, type Plan, type Subscription } from "./schemas";

/** Formules actives (lecture publique, RLS). */
export async function listActivePlans(): Promise<Plan[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("subscription_plans")
    .select("code, name, price_xof, duration_days, ai_level, categories, monthly_quota, kind, unit_cost, daily_unlock_limit, description, sort_order")
    .eq("is_active", true)
    .order("sort_order");
  if (error) throw new Error(`Formules indisponibles : ${error.message}`);
  return (data ?? []).flatMap((row) => {
    const parsed = planSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export type MySubscriptions = {
  /** Abonnement Illimité en cours. */
  current: Subscription | null;
  /** Abonnements Illimité achetés d'avance (ils commencent à la fin du précédent). */
  upcoming: Subscription[];
  /** Packs valables (non expirés) qui ont encore des crédits, le plus proche de l'expiration d'abord. */
  packs: Subscription[];
  /** Total des crédits de packs utilisables. */
  packCredits: number;
};

/** Packs et abonnements de l'utilisateur (RLS : les siens uniquement). */
export async function getMySubscriptions(userId: string): Promise<MySubscriptions> {
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("subscriptions")
    .select("id, plan_code, kind, unit_cost, ai_level, categories, quota_total, quota_used, starts_at, ends_at")
    .eq("user_id", userId)
    .gt("ends_at", now)
    .order("ends_at");
  const rows = (data ?? []).flatMap((row) => {
    const parsed = subscriptionSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const subs = rows.filter((s) => s.kind === "subscription").sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const packs = rows.filter((s) => s.kind === "pack" && s.starts_at <= now && (s.quota_total ?? 0) - s.quota_used > 0);
  return {
    current: subs.filter((s) => s.starts_at <= now).at(-1) ?? null,
    upcoming: subs.filter((s) => s.starts_at > now),
    packs,
    packCredits: packs.reduce((sum, s) => sum + Math.max(0, (s.quota_total ?? 0) - s.quota_used), 0),
  };
}

/** Conditions de la recharge libre (minimum, maximum, taux, prix des niveaux), lues en base. Null si illisibles. */
export async function getFreeTopupTerms(): Promise<FreeTopupTerms | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_free_topup_terms");
  if (error) {
    console.error("[subscriptions] get_free_topup_terms :", error.message);
    return null;
  }
  const parsed = freeTopupTermsSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
