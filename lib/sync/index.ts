import "server-only";

import { z } from "zod";
import { syncCompetitions, syncFixtures, syncResults, syncStandings } from "./jobs";
import { buildContexts, generatePredictions } from "./jobs-ai";
import { settlePredictions } from "./jobs-settle";
import { syncLive } from "./jobs-live";
import { verifyCompetitions } from "./jobs-planned-competitions";
import { syncStatistics } from "./jobs-statistics";
import { runJob, type RunJobOptions, type SyncJob, type SyncSummary } from "./runner";

/**
 * Registre des tâches planifiées (section 7).
 */
export const SYNC_JOBS = {
  "sync-competitions": syncCompetitions,
  "sync-fixtures": syncFixtures,
  "sync-standings": syncStandings,
  "sync-results": syncResults,
  "sync-statistics": syncStatistics,
  "build-contexts": buildContexts,
  "generate-predictions": generatePredictions,
  "settle-predictions": settlePredictions,
  "sync-live": syncLive,
  // Manuelle, jamais planifiée : ajout vérifié du Bénin et des coupes nationales (09/12/2026).
  "verify-competitions": verifyCompetitions,
} satisfies Record<string, SyncJob>;

export type SyncJobName = keyof typeof SYNC_JOBS;

export const syncJobNameSchema = z.enum(Object.keys(SYNC_JOBS) as [SyncJobName, ...SyncJobName[]]);

export function isSyncJobName(value: string): value is SyncJobName {
  return Object.hasOwn(SYNC_JOBS, value);
}

/** Tâches qui n'appellent jamais API-Football. */
const JOBS_WITHOUT_API: ReadonlySet<SyncJobName> = new Set<SyncJobName>(["settle-predictions"]);

export function runSyncJob(name: SyncJobName, options?: RunJobOptions): Promise<SyncSummary> {
  return runJob(name, SYNC_JOBS[name], { apiOptional: JOBS_WITHOUT_API.has(name), ...options });
}

export type { SyncSummary } from "./runner";
