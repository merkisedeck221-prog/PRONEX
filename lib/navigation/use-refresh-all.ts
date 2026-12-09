"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { refreshAllPagesAction } from "@/lib/navigation/actions";

/**
 * Recharge la page affichée ET oublie les autres pages gardées en mémoire par le
 * navigateur (solde, historique, pronostics à jour partout). Repli : router.refresh().
 */
export function useRefreshAll(): () => void {
  const router = useRouter();
  return useCallback(() => {
    refreshAllPagesAction().catch(() => router.refresh());
  }, [router]);
}
