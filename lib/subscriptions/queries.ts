import "server-only";

import { createClient } from "@/lib/supabase/server";
import { planSchema, subscriptionSchema, type Plan, type Subscription } from "./schemas";

/** Formules actives (lecture publique, RLS). */
export async function listActivePlans(): Promise<Plan[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("subscription_plans")
    .select("code, name, price_xof, duration_days, ai_level, categories, monthly_quota, daily_unlock_limit, description, sort_order")
    .eq("is_active", true)
    .order("sort_order");
  if (error) throw new Error(`Formules indisponibles : ${error.message}`);
  return (data ?? []).flatMap((row) => {
    const parsed = planSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export type MySubscriptions = { current: Subscription | null; upcoming: Subscription[] };

/** Abonnement en cours et abonnements à venir de l'utilisateur (RLS : les siens uniquement). */
export async function getMySubscriptions(userId: string): Promise<MySubscriptions> {
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("subscriptions")
    .select("id, plan_code, ai_level, categories, quota_total, quota_used, starts_at, ends_at")
    .eq("user_id", userId)
    .gt("ends_at", now)
    .order("starts_at");
  const rows = (data ?? []).flatMap((row) => {
    const parsed = subscriptionSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const current = rows.filter((s) => s.starts_at <= now).at(-1) ?? null;
  return { current, upcoming: rows.filter((s) => s.starts_at > now) };
}
