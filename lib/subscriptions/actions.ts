"use server";

import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/redirect";
import { requireUser } from "@/lib/auth/session";
import { getPaymentProvider, isProviderUsableBy, PaymentConfigError } from "@/lib/payments";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { PLAN_LABELS } from "./levels";
import { saspayErrorMessage } from "@/lib/payments/saspay";
import type { MobileMoneyNetwork } from "@/lib/payments/types";
import { mobileMoneySchema, startSubscriptionResultSchema, startSubscriptionSchema, subscriptionErrorMessage } from "./schemas";

export type StartSubscriptionState = { error?: string } | null;

const PAYMENT_SOON_MESSAGE = "Le paiement en ligne sera bientôt disponible. Aucun montant n'a été débité.";

/**
 * Choix d'une formule : crée le paiement « pending » (start_subscription :
 * prix LU EN BASE), ouvre le paiement chez le fournisseur et redirige. Seuls
 * `planCode` et `next` sont lus dans le formulaire : jamais de prix ni de durée.
 * L'abonnement n'est activé QUE par un paiement vérifié (apply_payment).
 */
export async function startSubscriptionAction(_prev: StartSubscriptionState, formData: FormData): Promise<StartSubscriptionState> {
  const user = await requireUser({ allowBanned: true });
  if (user.profile.is_banned) return { error: subscriptionErrorMessage("BANNED") };

  const input = startSubscriptionSchema.safeParse({ planCode: formData.get("planCode") });
  if (!input.success) return { error: "Formule invalide." };
  const next = safeNextPath(formData.get("next"), "/recharger");

  let provider;
  try {
    provider = getPaymentProvider();
  } catch (error) {
    if (error instanceof PaymentConfigError) return { error: "Le paiement est momentanément indisponible." };
    throw error;
  }
  // Audit C1 : le paiement simulé (sans argent réel) est réservé aux administrateurs en production.
  // Sandbox SasPay : même règle (aucun pack gratuit avec des numéros de test en production).
  if (!isProviderUsableBy(provider, user.profile.role)) return { error: PAYMENT_SOON_MESSAGE };
  // Mobile money (SasPay) : réseau et numéro validés AVANT de créer la commande.
  let mobileMoney: { network: MobileMoneyNetwork; phone: string; otp?: string } | undefined;
  if (provider.name === "saspay") {
    const mm = mobileMoneySchema.safeParse({
      network: formData.get("network"),
      phone: formData.get("phone"),
      otp: formData.get("otp") ?? undefined,
    });
    if (!mm.success) return { error: mm.error.issues[0]?.message ?? "Réseau ou numéro invalide." };
    mobileMoney = mm.data;
  }

  const limit = await enforceRateLimit([["subscription_start_user", user.id]]);
  if (!limit.allowed) return { error: limit.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_subscription", { p_plan_code: input.data.planCode, p_provider: provider.name });
  const created = startSubscriptionResultSchema.safeParse(data);
  if (error || !created.success) {
    console.error("[subscriptions] start_subscription :", error?.message ?? "réponse invalide");
    return { error: subscriptionErrorMessage(undefined) };
  }
  if (!created.data.ok) return { error: subscriptionErrorMessage(created.data.code) };
  const order = created.data;

  let checkout;
  try {
    checkout = await provider.createCheckout({
      topupId: order.topup_id,
      amountXof: order.amount_xof,
      user: { id: user.id, email: user.email || null, displayName: user.profile.display_name, phone: user.profile.phone },
      returnUrl: `/recharger/resultat?topup=${order.topup_id}&next=${encodeURIComponent(next)}`,
      description: `${order.plan_code === "UNLIMITED" ? "Abonnement" : "Pack"} ${PLAN_LABELS[order.plan_code]} PRONEX IA`,
      mobileMoney,
    });
  } catch (error) {
    console.error("[subscriptions] paiement :", (error as Error).message);
    // La commande reste « en attente » sans paiement : elle expire seule, rien n'est débité.
    return { error: provider.name === "saspay" ? saspayErrorMessage(error) : subscriptionErrorMessage(undefined) };
  }

  // Référence du fournisseur : écriture serveur, une seule fois (déclencheur protect_topup).
  const { error: refError } = await createAdminClient()
    .from("topups")
    .update({ provider_ref: checkout.providerRef })
    .eq("id", order.topup_id)
    .eq("user_id", user.id)
    .is("provider_ref", null);
  if (refError) {
    console.error("[subscriptions] provider_ref :", refError.message);
    return { error: subscriptionErrorMessage(undefined) };
  }

  redirect(checkout.redirectUrl);
}
