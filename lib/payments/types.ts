/**
 * Couche de paiement (RG-F6-2) : le reste de l'application ne connaît que
 * cette interface. Décision du porteur (07/12/2026) : PRONEX encaisse
 * UNIQUEMENT par SasPay, en mobile money (pas de carte, pas d'autre
 * prestataire). « mock » reste le paiement SIMULÉ des tests et des
 * prévisualisations (refusé en production dès que SasPay est configuré).
 */

export const PAYMENT_PROVIDER_NAMES = ["mock", "saspay"] as const;

/**
 * Réseaux mobile money acceptés (référentiel SasPay, codes exacts de
 * docs.saspay.me/api-reference/reference/formats). Décision du porteur
 * (07/12/2026) : Bénin + les 6 autres pays de la zone franc CFA d'Afrique de
 * l'Ouest (XOF) — mêmes prix, mêmes crédits. Aucune carte bancaire.
 * Exclus : réseaux marqués « inactif » chez SasPay (e_money_sn) et réseaux à
 * confirmation OTP APRÈS le push (wizall_sn), non pris en charge par PRONEX.
 */
export const MOBILE_MONEY_NETWORKS = [
  "mtn_bj", "moov_bj", "celtiis_bj",
  "orange_bf", "moov_bf",
  "orange_ci", "mtn_ci", "moov_ci", "wave_ci",
  "orange_ml", "moov_ml", "mobi_cash_ml",
  "airtel_ne",
  "orange_sn", "wave_sn", "freemoney_sn",
  "togocel", "moov_tg",
] as const;
export type MobileMoneyNetwork = (typeof MOBILE_MONEY_NETWORKS)[number];

/** Pays où PRONEX encaisse (tous en XOF : aucun change, mêmes prix). */
export const MOBILE_MONEY_COUNTRIES = ["BJ", "BF", "CI", "ML", "NE", "SN", "TG"] as const;
export type MobileMoneyCountry = (typeof MOBILE_MONEY_COUNTRIES)[number];
export const MOBILE_MONEY_COUNTRY_NAMES: Record<MobileMoneyCountry, string> = {
  BJ: "Bénin",
  BF: "Burkina Faso",
  CI: "Côte d'Ivoire",
  ML: "Mali",
  NE: "Niger",
  SN: "Sénégal",
  TG: "Togo",
};

export const MOBILE_MONEY_NETWORK_INFO: Record<
  MobileMoneyNetwork,
  {
    country: MobileMoneyCountry;
    label: string;
    /** Le client doit générer un code de paiement AVANT la demande (champ `otp` du softpay). */
    preOtp?: { instructions: string };
  }
> = {
  mtn_bj: { country: "BJ", label: "MTN MoMo" },
  moov_bj: { country: "BJ", label: "Moov Money" },
  celtiis_bj: { country: "BJ", label: "Celtiis Cash" },
  orange_bf: {
    country: "BF",
    label: "Orange Money",
    preOtp: { instructions: "Générez d'abord un code de paiement depuis votre menu Orange Money (code USSD d'Orange), puis saisissez-le ici." },
  },
  moov_bf: { country: "BF", label: "Moov Money" },
  orange_ci: {
    country: "CI",
    label: "Orange Money",
    preOtp: { instructions: "Composez #144*82# sur votre téléphone pour obtenir votre code de paiement Orange Money, puis saisissez-le ici." },
  },
  mtn_ci: { country: "CI", label: "MTN MoMo" },
  moov_ci: { country: "CI", label: "Moov Money" },
  wave_ci: { country: "CI", label: "Wave" },
  orange_ml: { country: "ML", label: "Orange Money" },
  moov_ml: { country: "ML", label: "Moov Money" },
  mobi_cash_ml: { country: "ML", label: "Mobi Cash" },
  airtel_ne: { country: "NE", label: "Airtel Money" },
  orange_sn: { country: "SN", label: "Orange Money" },
  wave_sn: { country: "SN", label: "Wave" },
  freemoney_sn: { country: "SN", label: "Free Money" },
  togocel: { country: "TG", label: "Togocel Money" },
  moov_tg: { country: "TG", label: "Moov Money" },
};

/** Libellé court d'un réseau (« Orange Money »). */
export const MOBILE_MONEY_LABELS: Record<MobileMoneyNetwork, string> = Object.fromEntries(
  MOBILE_MONEY_NETWORKS.map((n) => [n, MOBILE_MONEY_NETWORK_INFO[n].label]),
) as Record<MobileMoneyNetwork, string>;

export function networksOfCountry(country: MobileMoneyCountry): MobileMoneyNetwork[] {
  return MOBILE_MONEY_NETWORKS.filter((n) => MOBILE_MONEY_NETWORK_INFO[n].country === country);
}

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
  mobileMoney?: { network: MobileMoneyNetwork; phone: string; otp?: string };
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
