import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { getProviderForWebhook } from "./index";
import { WebhookIgnoredError, WebhookVerificationError, type WebhookResult } from "./types";
import { applyPaymentResultSchema, webhookReply } from "./webhook-response";

/**
 * Traitement d'une notification de paiement (route /api/payments/webhook/[provider]).
 * 1. le fournisseur vérifie l'authenticité (signature) et extrait référence,
 *    statut, montant et devise PAYÉS, identifiant de notification ;
 * 2. si le fournisseur sait le faire (getStatus), un paiement « réussi » est
 *    reconfirmé par un appel serveur à serveur avant tout crédit ;
 * 3. apply_payment() (clé secrète, une transaction PostgreSQL) : anti-rejeu
 *    (payment_events), contrôle du montant et de la devise, puis apply_topup().
 * Aucune donnée du navigateur n'intervient ; l'URL de retour ne crédite jamais.
 */
export async function processPaymentWebhook(providerName: string, request: Request): Promise<Response> {
  const provider = getProviderForWebhook(providerName);
  if (!provider) return Response.json({ ok: false, error: "Fournisseur inconnu ou désactivé." }, { status: 404 });

  let notification;
  try {
    notification = await provider.handleWebhook(request);
  } catch (error) {
    if (error instanceof WebhookIgnoredError) {
      return Response.json({ ok: true, ignored: true }, { status: 200 });
    }
    if (error instanceof WebhookVerificationError) {
      return Response.json({ ok: false, error: "Notification non authentique." }, { status: 401 });
    }
    console.error("[payments] webhook :", (error as Error).message);
    return Response.json({ ok: false, error: "Erreur interne." }, { status: 500 });
  }

  // Compte marchand partagé (ex. SasPay Digiflex : d'autres ventes que PRONEX) :
  // une transaction qui ne correspond à AUCUNE recharge PRONEX est ignorée (200),
  // sans appel au fournisseur ni écriture.
  if (provider.name !== "mock" && !(await isKnownTopup(provider.name, notification.providerRef))) {
    return Response.json({ ok: true, ignored: true }, { status: 200 });
  }

  // Double vérification auprès du fournisseur (vrais fournisseurs) : on ne croit
  // pas un « réussi » sur parole, même signé.
  if (notification.status === "succeeded" && provider.getStatus) {
    try {
      const confirmed = await provider.getStatus(notification.providerRef);
      if (confirmed !== "succeeded") {
        console.error("[payments] statut non confirmé par le fournisseur :", notification.providerRef, confirmed);
        return Response.json({ ok: false, error: "Paiement non confirmé par le fournisseur." }, { status: 409 });
      }
    } catch (error) {
      console.error("[payments] vérification du statut impossible :", (error as Error).message);
      return Response.json({ ok: false, error: "Vérification impossible, réessayez." }, { status: 503 });
    }
  }

  const applied = await applyVerifiedPayment(provider.name, notification);
  if (!applied) return Response.json({ ok: false, error: "Erreur interne." }, { status: 500 });
  const reply = webhookReply(applied);
  return Response.json(reply.body, { status: reply.status });
}

/**
 * apply_payment() pour une notification VÉRIFIÉE (webhook signé ou relecture active
 * chez le fournisseur) : anti-rejeu, montant et devise comparés, une transaction.
 * null si la base est indisponible ou la réponse illisible.
 */
export async function applyVerifiedPayment(providerName: string, notification: WebhookResult) {
  let db;
  try {
    db = createAdminClient();
  } catch (error) {
    console.error("[payments] client serveur indisponible :", (error as Error).message);
    return null;
  }
  const { data, error } = await db.rpc("apply_payment", {
    p_provider: providerName,
    p_event_id: notification.eventId,
    p_provider_ref: notification.providerRef,
    p_status: notification.status,
    p_amount_xof: notification.amountXof as number,
    p_currency: notification.currency as string,
  });
  const parsed = applyPaymentResultSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error("[payments] apply_payment :", error?.message ?? "réponse invalide");
    return null;
  }
  if (parsed.data.review) console.error("[payments] notification mise de côté pour vérification :", parsed.data.code, notification.providerRef);
  return parsed.data;
}

/** La référence du fournisseur correspond-elle à une recharge PRONEX ? (erreur : true, pour ne rien perdre) */
async function isKnownTopup(providerName: string, providerRef: string): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient()
      .from("topups")
      .select("id")
      .eq("provider", providerName)
      .eq("provider_ref", providerRef)
      .limit(1)
      .maybeSingle();
    if (error) return true;
    return data !== null;
  } catch {
    return true;
  }
}
