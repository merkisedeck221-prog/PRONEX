import type { ComboMode } from "./pricing";
import type { ComboRisk } from "./summary";

/** Match à produire dans une version (lu en base après start_combo_version). */
export interface RunLeg {
  legId: string;
  fixtureId: number;
  position: number;
  mode: ComboMode;
  forcedMarket: string | null;
  aiLevel: string;
  /** Catégories du lot qui a payé : l'IA ne choisit que parmi elles. */
  categories: string[];
}

export interface LegAlternative {
  market: string;
  selection: string;
  selectionLabel: string;
  probability: number;
}

/** Pronostic d'un match, prêt à être enregistré (complete_combo_leg). */
export interface LegOutput {
  market: string;
  selection: string;
  selectionLabel: string;
  probability: number; // 1-99
  confidence: number; // 5-90
  risk: ComboRisk;
  reasoning: string;
  alternative: LegAlternative | null;
  dataGaps: string[];
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

/** Données chargées pour un match (dossier ou direct) + empreinte. */
export interface LoadedLeg {
  fingerprint: string;
  teams: { home: string; away: string };
  label: string;
  competitionId: number;
  kickoffAt: string;
  /** Version des événements du direct (refus « LIVE_CHANGED » si elle a changé). */
  eventVersion: number | null;
  snapshot: Record<string, unknown>;
  payload: unknown;
}

/** Ligne enregistrée telle que relue en base (contenu adapté au niveau du lot). */
export interface StoredLeg {
  id: string;
  fixture_id: number;
  mode: string;
  status: string;
  market: string | null;
  selection: string | null;
  selection_label: string | null;
  probability: number | null;
  confidence: number | null;
  risk: string | null;
  reasoning: string | null;
  alternative: unknown;
  credits_charged: number;
  refunded_at: string | null;
  error: string | null;
}

export type ComboEvent =
  /** Même clé d'idempotence déjà utilisée (double clic, reconnexion) : relire la version, rien n'est débité deux fois. */
  | { type: "resume"; versionId: string; status: string }
  | { type: "version"; versionId: string; legs: { legId: string; fixtureId: number; mode: string; status: string }[] }
  | { type: "leg_started"; legId: string; fixtureId: number }
  | { type: "leg_done"; legId: string; fixtureId: number; cacheHit: boolean; latencyMs: number; leg: StoredLeg }
  | { type: "leg_failed"; legId: string; fixtureId: number; refunded: number; message: string }
  | { type: "leg_excluded"; legId: string; fixtureId: number; reason: string; refunded: number }
  | { type: "summary"; summary: Record<string, unknown> }
  | { type: "done"; status: string; creditsRefunded: number; latencyMs: number }
  | { type: "error"; code: string; message: string };

export class ComboLegError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ComboLegError";
  }
}
