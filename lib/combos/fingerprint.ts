import { createHash } from "node:crypto";
import type { ComboMode } from "./pricing";

/**
 * Empreinte des données d'un match : deux demandes avec la même empreinte (même match,
 * mêmes données, même niveau, même marché imposé) reçoivent la même analyse, servie
 * depuis le cache partagé (`combo_leg_cache`) au lieu d'un nouvel appel à l'IA.
 * Dès qu'une donnée change (dossier, compositions, blessures, cotes, événement du direct),
 * l'empreinte change et une nouvelle analyse est produite.
 */

export interface PrematchFingerprintInput {
  /** Horodatage de mise à jour du dossier (`match_contexts.updated_at`), null si absent. */
  contextUpdatedAt: string | null;
  lineupsAvailable: boolean;
  injuriesCount: number;
  /** Cotes avant-match 1N2 (ou null) : arrondies au dixième pour ignorer le bruit. */
  odds: { home: number; draw: number; away: number } | null;
  kickoffAt: string;
}

export interface LiveFingerprintInput {
  eventVersion: number;
  status: string;
  minute: number | null;
}

/** Les probabilités du direct sont recalculées par tranche de 5 minutes. */
export const LIVE_MINUTE_BUCKET = 5;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function prematchFingerprint(input: PrematchFingerprintInput): string {
  return [
    "pm",
    input.contextUpdatedAt ?? "none",
    input.lineupsAvailable ? "L1" : "L0",
    `I${input.injuriesCount}`,
    input.odds ? `O${round1(input.odds.home)}/${round1(input.odds.draw)}/${round1(input.odds.away)}` : "O-",
    input.kickoffAt,
  ].join("|");
}

export function liveFingerprint(input: LiveFingerprintInput): string {
  const bucket = input.minute === null ? "na" : String(Math.floor(input.minute / LIVE_MINUTE_BUCKET));
  return ["lv", `E${input.eventVersion}`, input.status, `M${bucket}`].join("|");
}

export interface CacheKeyInput {
  fixtureId: number;
  mode: ComboMode;
  forcedMarket: string | null;
  aiLevel: string;
  /** Catégories autorisées par le lot (l'IA ne choisit que parmi elles). */
  categories: readonly string[];
  fingerprint: string;
  promptVersion: string;
}

/** Clé du cache partagé : lisible au début (match, mode), condensée ensuite. */
export function comboCacheKey(input: CacheKeyInput): string {
  const digest = createHash("sha256")
    .update(
      [
        input.promptVersion,
        input.forcedMarket ?? "AI",
        input.aiLevel,
        [...input.categories].sort().join(","),
        input.fingerprint,
      ].join("§"),
    )
    .digest("hex")
    .slice(0, 32);
  return `combo:${input.fixtureId}:${input.mode}:${digest}`;
}
