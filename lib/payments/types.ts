/**
 * Couche de paiement (RG-F6-2) : le reste de l'application ne connaît que
 * cette interface. Décision du porteur (07/12/2026) : PRONEX encaisse
 * UNIQUEMENT par SasPay, en mobile money (pas de carte, pas d'autre
 * prestataire). « mock » reste le paiement SIMULÉ des tests et des
 * prévisualisations (refusé en production dès que SasPay est configuré).
 */

export const PAYMENT_PROVIDER_NAMES = ["mock", "saspay"] as const;

/** Réseaux mobile money acceptés (Bénin, référentiel SasPay). Aucune carte bancaire. */
export const MOBILE_MONEY_NETWORKS = ["mtn_bj", "moov_bj", "celtiis_bj"] as const;
export type MobileMoneyNetwork = (typeof MOBILE_MONEY_NETWORKS)[number];
export const MOBILE_MONEY_LABELS: Record<MobileMoneyNetwork, string> = {
  mtn_bj: "MTN MoMo",
  moov_bj: "Moov Money",
  celtiis_bj: "Celtiis Cash",
};
export type PaymentProviderName = (typeof PAYMENT_PROVIDER_NAMES)[number];

/** Statut final d'un paiement, tel que transmis à apply_topup(). */
export type FinalPaymentStatus = "succeeded" | "failed" | "cancelled";
export type PaymentStatus = FinalPaymentStatus | "pending";

export type CheckoutUser = {
  id: string;
  email: string | null;
  displayName: string;
  phone: string | null;
};

export type CreateCheckoutInput = {
  /** Identifiant de la ligne topups (pending). */
  topupId: string;
  /** Montant LU EN BASE (credit_packs), jamais reçu du navigateur. */
  amountXof: number;
  user: CheckoutUser;
  /** Chemin interne vers lequel revenir après le paiement (page de résultat). */
  returnUrl: string;
  /** Libellé affiché par le fournisseur (« Pack Basic : 25 crédits »). */
  description: string;
  /** Mobile money : réseau et numéro du payeur (saisis par le client, validés côté serveur). */
  mobileMoney?: { network: MobileMoneyNetwork; phone: string };
};

export type CreateCheckoutResult = {
  /** URL (interne ou externe) où envoyer le client : page de paiement ou page de suivi. */
  redirectUrl: string;
  /** Référence unique du paiement chez le fournisseur (topups.provider_ref). */
  providerRef: string;
};

/**
 * Notification de paiement VÉRIFIÉE (signature contrôlée par le fournisseur).
 * Le montant et la devise sont ceux PAYÉS selon le fournisseur : apply_payment()
 * les compare au prix enregistré de la recharge et ne crédite qu'en cas d'égalité.
 */
export type WebhookResult = {
  providerRef: string;
  status: FinalPaymentStatus;
  /** Identifiant unique de la notification chez le fournisseur (anti-rejeu, table payment_events). */
  eventId: string;
  /** Montant réellement payé, en francs CFA entiers (obligatoire pour un paiement réussi). */
  amountXof: number | null;
  /** Devise du paiement (« XOF » attendu). */
  currency: string | null;
};

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  /** true = paiement de test (bandeau « Paiement de test »). */
  readonly isTest: boolean;
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  /**
   * Vérifie l'authenticité de la notification (signature) puis renvoie la
   * référence et le statut. Lève WebhookVerificationError si elle est invalide.
   */
  handleWebhook(request: Request): Promise<WebhookResult>;
  /** Facultatif : vérification active du statut auprès du fournisseur. */
  getStatus?(providerRef: string): Promise<PaymentStatus>;
  /**
   * Facultatif : relecture ACTIVE d'un paiement chez le fournisseur (serveur à
   * serveur, clé secrète) quand la notification tarde ou n'arrive pas. Renvoie le
   * même résultat qu'un webhook vérifié si le paiement est final, sinon null.
   */
  checkPayment?(providerRef: string): Promise<WebhookResult | null>;
}

/** Notification non authentique ou mal formée : répondre 401/400, ne rien créditer. */
export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

/**
 * Notification authentique mais sans effet (événement intermédiaire, test,
 * échec d'une tentative que le client peut refaire) : répondre 200, ne rien créditer.
 */
export class WebhookIgnoredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookIgnoredError";
  }
}

/** Fournisseur inconnu, non implémenté ou refusé dans cet environnement. */
export class PaymentConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentConfigError";
  }
}
