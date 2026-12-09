"use server";

import { revalidatePath } from "next/cache";

/**
 * Vide le cache de navigation du NAVIGATEUR (pages gardées 30 s, voir
 * next.config.ts, staleTimes) après une opération qui change des données
 * (déblocage, génération, combiné, coupon, paiement, double authentification).
 * Ne lit ni n'écrit aucune donnée : aucun contrôle d'accès nécessaire.
 * La page affichée est renvoyée à jour par la même réponse.
 */
export async function refreshAllPagesAction(): Promise<void> {
  revalidatePath("/", "layout");
}
