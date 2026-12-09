import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createComboDeps, loadRunLegs, loadRunSettings, prepareLegs } from "./deps";
import { runComboVersion } from "./run";
import type { StartResult } from "./schemas";
import type { ComboEvent } from "./types";

/**
 * Exécution d'une version déjà PAYÉE (start_combo_version, session de l'utilisateur) :
 * clé secrète à partir d'ici, uniquement pour le moteur (lecture des matchs en attente,
 * dossiers, IA, écriture par complete/fail/finish_combo_version). Aucun contenu n'est
 * envoyé au navigateur sans avoir été relu en base après adaptation au niveau du lot.
 */

/** Budget total d'une génération (la route a maxDuration = 60 s). */
export const COMBO_BUDGET_MS = 50_000;
/** Part du budget réservée à la préparation (dossiers manquants, statistiques du direct). */
const PREPARE_SHARE = 0.3;

const EXCLUSION_MESSAGES: Record<string, string> = {
  FINISHED: "Match terminé : exclu, non facturé.",
  LOCKED: "Match commencé ou verrouillé : exclu, non facturé.",
  HIDDEN: "Match indisponible : exclu, non facturé.",
};

export function exclusionMessage(reason: string | null | undefined): string {
  return EXCLUSION_MESSAGES[reason ?? ""] ?? "Match exclu, non facturé.";
}

export async function executeComboVersion(
  start: Extract<StartResult, { existing: false }>,
  emit: (event: ComboEvent) => void,
  startedAt: number = Date.now(),
): Promise<void> {
  emit({
    type: "version",
    versionId: start.version_id,
    legs: start.legs.map((leg) => ({ legId: leg.id, fixtureId: leg.fixture_id, mode: leg.mode, status: leg.status })),
  });
  for (const leg of start.legs.filter((l) => l.status === "excluded")) {
    emit({ type: "leg_excluded", legId: leg.id, fixtureId: leg.fixture_id, reason: exclusionMessage(leg.reason), refunded: 0 });
  }

  const db = createAdminClient();
  try {
    const legs = await loadRunLegs(db, start.version_id);
    const elapsed = () => Date.now() - startedAt;
    await prepareLegs(db, legs, Math.max(3_000, Math.floor(COMBO_BUDGET_MS * PREPARE_SHARE)));
    const settings = await loadRunSettings(db, Math.max(5_000, COMBO_BUDGET_MS - elapsed()));
    await runComboVersion({ versionId: start.version_id, legs, settings, onEvent: emit }, createComboDeps(db));
  } catch (error) {
    // Les matchs restés en attente sont remboursés par finish/expire_stale_combo_versions.
    console.error("[combo] génération interrompue :", (error as Error).message);
    try {
      await db.rpc("finish_combo_version", { p_version_id: start.version_id, p_summary: null, p_metrics: { latency_ms: Date.now() - startedAt } });
    } catch {
      // expire_stale_combo_versions prendra le relais.
    }
    emit({ type: "error", code: "ENGINE_ERROR", message: "La génération a été interrompue : les matchs non analysés ne sont pas facturés." });
  }
}
