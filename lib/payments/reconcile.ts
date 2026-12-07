import "server-only";

import { getProviderForWebhook } from "./index";
import { applyVerifiedPayment } from "./webhook";

/**
 * Relecture ACTIVE d'une recharge en attente, auprès du fournisseur (serveur à
 * serveur, clé secrète) — règle SasPay : « le statut réel vient de
 * GET /payments/{id}/verify/ (ou d'un webhook vérifié) ».
 * - En sandbox SasPay, le statut n'avance que lorsqu'on le demande ;
 * - en réel, c'est un filet de sécurité si une notification se perd.
 * Rien ne vient du navigateur : seule la référence ENREGISTRÉE en base est relue,
 * et le résultat passe par apply_payment (même identifiant d'événement que le
 * webhook : anti-rejeu, montant et devise comparés au prix en base).
 * Toute erreur est silencieuse : la page continue d'attendre le webhook.
 */
export async function reconcilePendingTopup(topup: {
  status: string;
  provider: string;
  provider_ref: string | null;
  created_at: string;
}): Promise<boolean> {
  if (topup.status !== "pending" || !topup.provider_ref) return false;
  // Laisse au fournisseur le temps d'enregistrer la demande.
  if (Date.now() - new Date(topup.created_at).getTime() < 3_000) return false;
  const provider = getProviderForWebhook(topup.provider);
  if (!provider?.checkPayment) return false;
  try {
    const result = await provider.checkPayment(topup.provider_ref);
    if (!result || result.providerRef !== topup.provider_ref) return false;
    const applied = await applyVerifiedPayment(provider.name, result);
    return Boolean(applied?.ok);
  } catch (error) {
    console.error("[payments] relecture du paiement :", (error as Error).message);
    return false;
  }
}
