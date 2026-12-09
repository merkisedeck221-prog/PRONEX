/**
 * Seuils de limitation des tentatives (audit E2). Règles PURES, testées.
 * Fenêtres fixes : `max` tentatives par `windowSeconds`.
 */
export const RATE_LIMITS = {
  /** Connexion : par IP (plusieurs comptes) et par e-mail visé (devinette de mot de passe). */
  signin_ip: { max: 20, windowSeconds: 15 * 60 },
  signin_email: { max: 8, windowSeconds: 15 * 60 },
  /** Inscription : création de comptes en masse. */
  signup_ip: { max: 5, windowSeconds: 60 * 60 },
  /** Mot de passe oublié : envoi d'e-mails en masse. */
  forgot_ip: { max: 5, windowSeconds: 15 * 60 },
  forgot_email: { max: 3, windowSeconds: 60 * 60 },
  /** Vérification du mot de passe actuel (changement de mot de passe), par compte. */
  password_check_user: { max: 5, windowSeconds: 15 * 60 },
  /** Nouveau mot de passe après le lien de réinitialisation, par IP. */
  reset_ip: { max: 10, windowSeconds: 15 * 60 },
  /**
   * Analyses IA à la demande, par compte et par 24 h (en plus des 5 demandes /
   * 10 min de request_generation et du plafond global AI_DAILY_GENERATION_LIMIT).
   */
  generation_request_user: { max: 30, windowSeconds: 24 * 60 * 60 },
  // Plus large que la demande : ne se déclenche que si request_generation est appelée en direct (RPC).
  generation_run_user: { max: 60, windowSeconds: 24 * 60 * 60 },
  /** Commandes d'abonnement par compte (la base limite aussi à 10 paiements en attente / heure). */
  subscription_start_user: { max: 10, windowSeconds: 60 * 60 },
  /** Générations de coupons live (module Live) par compte : appels API-Football et OpenAI. */
  live_generate_user: { max: 40, windowSeconds: 60 * 60 },
  /** Combiné : générations complètes et régénérations par compte (la base impose aussi un délai par match). */
  combo_generate_user: { max: 30, windowSeconds: 60 * 60 },
  combo_regen_user: { max: 60, windowSeconds: 60 * 60 },
  /** Combiné : création, ajout / retrait de matchs, marché imposé, archivage. */
  combo_manage_user: { max: 300, windowSeconds: 60 * 60 },
} as const satisfies Record<string, { max: number; windowSeconds: number }>;

export type RateLimitName = keyof typeof RATE_LIMITS;

/** Message français affiché quand la limite est atteinte. */
export function rateLimitMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Trop de tentatives. Pour protéger votre compte, réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`;
}
