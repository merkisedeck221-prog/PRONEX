import "server-only";

import { headers } from "next/headers";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { HAD_SESSION_HEADER, PATHNAME_HEADER } from "@/lib/auth/constants";
import { loginUrl } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/database";

/**
 * Utilitaires serveur d'authentification (Data Access Layer).
 * Toutes les vérifications se font côté serveur, jamais dans le navigateur.
 */

export type Profile = Tables<"profiles">;

export type CurrentUser = {
  id: string;
  email: string;
  profile: Profile;
};


export class BannedAccountError extends Error {
  constructor() {
    super("Ce compte est suspendu.");
    this.name = "BannedAccountError";
  }
}

/**
 * Utilisateur connecté et son profil, ou null.
 * getUser() interroge Supabase Auth : le jeton est vérifié côté serveur.
 * Mis en cache pour la durée d'UNE requête (React cache), jamais entre requêtes.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Toujours rendu à la requête : une page qui dépend de la session ne doit jamais
  // être pré-rendue au build (même si Supabase n'est pas encore configuré).
  await connection();

  let supabase;
  try {
    supabase = await createClient();
  } catch (error) {
    // Variables Supabase absentes : aucun utilisateur ne peut être connecté.
    console.error("[auth] Client Supabase indisponible :", (error as Error).message);
    return null;
  }

  let user: { id: string; email: string };
  try {
    // getClaims() vérifie la SIGNATURE du jeton (clé asymétrique ES256 du projet,
    // clés publiques gardées en mémoire par la bibliothèque) et son expiration,
    // sans aller-retour vers Supabase Auth (performance, 09/12/2026). Si le projet
    // revenait à une clé symétrique, la bibliothèque repasse d'elle-même par getUser().
    const { data, error } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (error || !claims?.sub || claims.role !== "authenticated") return null;
    user = { id: claims.sub, email: typeof claims.email === "string" ? claims.email : "" };
  } catch (error) {
    // Cookie de session illisible ou corrompu : traité comme une session absente.
    console.error("[auth] Session illisible :", (error as Error).message);
    return null;
  }

  // Le profil confirme que le compte existe toujours (et porte rôle et suspension).
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();
  if (profileError || !profile) {
    console.error("[auth] Profil introuvable pour l'utilisateur", user.id, profileError?.message);
    return null;
  }

  return { id: user.id, email: user.email, profile };
});

/** Chemin demandé par le navigateur (posé par proxy.ts), pour revenir après connexion. */
export async function getRequestedPath(): Promise<string | null> {
  return (await headers()).get(PATHNAME_HEADER);
}

/**
 * Exige une session. Sans session : redirection vers /connexion?next=<page demandée>.
 * Compte suspendu (RG-F1-2) : lève BannedAccountError, sauf si allowBanned
 * (utilisé par la mise en page pour afficher le message de suspension).
 */
/** Un cookie de session Supabase existe mais n'est plus valide : session expirée (message dédié à la connexion). */
async function hadSession(): Promise<boolean> {
  // Posé par proxy.ts avant le rafraîchissement de session (cookie expiré ou corrompu effacé ensuite).
  return (await headers()).get(HAD_SESSION_HEADER) === "1";
}

export async function requireUser(options: { allowBanned?: boolean } = {}): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl(await getRequestedPath(), { expired: await hadSession() }));
  if (user.profile.is_banned && !options.allowBanned) throw new BannedAccountError();
  return user;
}

/** Page de double authentification des administrateurs (hors de /admin). */
export const ADMIN_MFA_PATH = "/securite-admin";

/** État de la double authentification de la session : à activer, à valider, ou validée. */
export async function getAdminMfaState(): Promise<"enroll" | "verify" | "ok"> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return "enroll";
  if (data.currentLevel === "aal2") return "ok";
  return data.nextLevel === "aal2" ? "verify" : "enroll";
}

/**
 * Exige le rôle admin, vérifié côté serveur par la fonction SQL is_admin()
 * (rôle admin, compte non suspendu ET session validée par la double
 * authentification, niveau « aal2 »). Sinon : 404, pour ne pas révéler
 * l'espace admin. Un administrateur dont la session n'est pas encore validée
 * par un code est envoyé vers /securite-admin (activation ou saisie du code).
 */
export async function requireAdmin(): Promise<CurrentUser> {
  const { user, isAdmin } = await adminCheck();
  if (!user) notFound();
  if (user.profile.role !== "admin" || user.profile.is_banned) notFound();
  if (isAdmin) return user;

  // is_admin() exige une session « aal2 » : sans elle, on propose la double authentification.
  const mfa = await getAdminMfaState();
  if (mfa !== "ok") redirect(`${ADMIN_MFA_PATH}?next=${encodeURIComponent((await getRequestedPath()) ?? "/admin")}`);
  notFound();
}

/**
 * Profil et verdict SQL is_admin() lancés EN PARALLÈLE (performance, 09/12/2026),
 * une seule fois par requête (React cache : la mise en page et la page partagent
 * le résultat, jamais d'une requête à l'autre). is_admin() vérifie à lui seul rôle,
 * suspension et niveau aal2 de la session : c'est lui qui décide.
 */
const adminCheck = cache(async (): Promise<{ user: CurrentUser | null; isAdmin: boolean }> => {
  const supabase = await createClient();
  const [user, rpc] = await Promise.all([getCurrentUser(), supabase.rpc("is_admin")]);
  return { user, isAdmin: !rpc.error && rpc.data === true };
});
