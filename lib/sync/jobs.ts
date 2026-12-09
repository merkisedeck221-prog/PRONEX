import "server-only";

import { z } from "zod";
import {
  chunk,
  dateWindow,
  FINISHED_STATUSES,
  fixtureResultUpdate,
  fixtureToRow,
  leagueToCompetitionUpdate,
  NOT_PLAYED_STATUSES,
  standingRowsFromApi,
  standingToRow,
  teamToRow,
} from "@/lib/api-football/convert";
import { fixtureItemSchema, leagueItemSchema, standingsItemSchema, teamItemSchema } from "@/lib/api-football/schemas";
import type { Tables } from "@/types/database";
import { MIN_TIME_FOR_CALL_MS, type SyncContext } from "./runner";
import { ensureTeams } from "./teams";

/**
 * Tâches de synchronisation (cahier des charges, section 7). Toutes sont
 * idempotentes (upsert sur les identifiants API) et s'arrêtent proprement
 * avant la limite de temps ou quand le budget quotidien est atteint.
 */

type Competition = Tables<"competitions">;

async function activeCompetitions(ctx: SyncContext): Promise<Competition[]> {
  const { data, error } = await ctx.db
    .from("competitions")
    .select("*")
    .eq("is_active", true)
    .order("sort_order");
  if (error) throw new Error(`competitions : ${error.message}`);
  return data ?? [];
}

export type RotatingJob = "sync-competitions" | "sync-fixtures" | "sync-standings";

/**
 * Ordre de passage d'une tâche par compétition : jamais synchronisée d'abord,
 * puis la tentative la plus ancienne ; à égalité, l'ordre d'affichage. Si la
 * limite de temps coupe la tâche, l'exécution suivante reprend là où elle
 * s'est arrêtée au lieu de recommencer par le haut de la liste.
 */
export function orderByLeastRecentlySynced<T extends { id: number; sort_order: number }>(
  competitions: readonly T[],
  lastSynced: ReadonlyMap<number, string>,
): T[] {
  const time = (c: T) => {
    const at = lastSynced.get(c.id);
    return at ? Date.parse(at) : Number.NEGATIVE_INFINITY;
  };
  return [...competitions].sort((a, b) => time(a) - time(b) || a.sort_order - b.sort_order || a.id - b.id);
}

async function competitionsForJob(ctx: SyncContext, job: RotatingJob): Promise<Competition[]> {
  const competitions = await activeCompetitions(ctx);
  const { data, error } = await ctx.db.from("competition_sync_state").select("competition_id, synced_at").eq("job", job);
  if (error) throw new Error(`competition_sync_state : ${error.message}`);
  const lastSynced = new Map((data ?? []).map((row) => [row.competition_id, row.synced_at]));
  return orderByLeastRecentlySynced(competitions, lastSynced);
}

/** Note la tentative (réussie ou non) : la compétition repasse en fin de file. */
async function markSynced(ctx: SyncContext, job: RotatingJob, competitionId: number): Promise<void> {
  const { error } = await ctx.db
    .from("competition_sync_state")
    .upsert({ competition_id: competitionId, job, synced_at: new Date().toISOString() }, { onConflict: "competition_id,job" });
  if (error) ctx.error(`competition_sync_state : ${error.message}`);
}

function hasStandings(competition: Competition): boolean {
  const coverage = (competition.coverage ?? {}) as { standings?: boolean };
  return competition.type === "league" || coverage.standings === true;
}

function outOfTime(ctx: SyncContext, label: string): boolean {
  if (ctx.timeLeft() >= MIN_TIME_FOR_CALL_MS) return false;
  ctx.error(`Temps limite atteint : ${label} reporté à la prochaine exécution.`);
  return true;
}

/**
 * Boucle commune des tâches « une requête par compétition » : ordre de
 * rotation, arrêt avant la limite de temps, erreurs isolées par compétition,
 * tentative notée (réussie ou non) pour passer la main aux suivantes.
 * `handle` renvoie "stop" si la compétition est interrompue à mi-chemin
 * (elle n'est alors pas notée et repasse en tête à l'exécution suivante).
 */
async function forEachCompetition(
  ctx: SyncContext,
  job: RotatingJob,
  handle: (competition: Competition) => Promise<void | "stop">,
  eligible: (competition: Competition) => boolean = () => true,
): Promise<void> {
  for (const competition of await competitionsForJob(ctx, job)) {
    if (!eligible(competition)) continue;
    if (outOfTime(ctx, competition.name)) break;
    try {
      if ((await handle(competition)) === "stop") break;
    } catch (error) {
      if ((error as Error).name === "BudgetExceededError") throw error;
      ctx.error(`${competition.name} : ${(error as Error).message}`);
    }
    await markSynced(ctx, job, competition.id);
  }
}

// ----------------------------------------------------------------------------
// sync-competitions : saison en cours, couverture et équipes (~2 appels / compétition)
// ----------------------------------------------------------------------------
export async function syncCompetitions(ctx: SyncContext): Promise<void> {
  await forEachCompetition(ctx, "sync-competitions", async (competition) => {
    const leagues = await ctx.api.get("/leagues", { id: competition.api_league_id, current: "true" }, z.array(leagueItemSchema));
    const item = leagues.data[0];
    if (!item) {
      ctx.error(`${competition.name} : aucune saison en cours renvoyée par /leagues.`);
      return;
    }
    const update = leagueToCompetitionUpdate(item);
    const { error } = await ctx.db
      .from("competitions")
      .update({ logo_url: update.logo_url, current_season: update.current_season, coverage: update.coverage, country: update.country, type: update.type })
      .eq("id", competition.id);
    if (error) throw new Error(`mise à jour : ${error.message}`);
    ctx.processed(1);

    if (!update.current_season) return;
    if (outOfTime(ctx, `équipes de ${competition.name}`)) return "stop";

    const teams = await ctx.api.get("/teams", { league: competition.api_league_id, season: update.current_season }, z.array(teamItemSchema));
    const rows = teams.data.map((team) => teamToRow(team, competition.category === "international"));
    if (rows.length > 0) {
      const { error: teamError } = await ctx.db.from("teams").upsert(rows, { onConflict: "api_team_id" });
      if (teamError) throw new Error(`équipes : ${teamError.message}`);
    }
    ctx.processed(rows.length);
  });
}

// ----------------------------------------------------------------------------
// sync-fixtures : matchs des 14 prochains jours et des 3 derniers (1 appel / compétition)
// ----------------------------------------------------------------------------
export async function syncFixtures(ctx: SyncContext): Promise<void> {
  const window = dateWindow(ctx.now, 3, 14);
  const upcomingByCompetition: Record<string, number> = {};

  await forEachCompetition(
    ctx,
    "sync-fixtures",
    async (competition) => {
      const result = await ctx.api.get(
        "/fixtures",
        { league: competition.api_league_id, season: competition.current_season!, from: window.from, to: window.to },
        z.array(fixtureItemSchema),
      );
      const items = result.data;
      if (items.length === 0) {
        upcomingByCompetition[competition.name] = 0;
        return;
      }

      const isNational = competition.category === "international";
      const teamIds = await ensureTeams(ctx.db, items.flatMap((i) => [i.teams.home, i.teams.away]), isNational);

      const { data: existing, error: readError } = await ctx.db
        .from("fixtures")
        .select("api_fixture_id, original_kickoff_at")
        .in("api_fixture_id", items.map((i) => i.fixture.id));
      if (readError) throw new Error(`lecture des matchs : ${readError.message}`);
      const originalKickoff = new Map((existing ?? []).map((row) => [row.api_fixture_id, row.original_kickoff_at]));

      const rows = items.flatMap((item) => {
        const homeTeamId = teamIds.get(item.teams.home.id);
        const awayTeamId = teamIds.get(item.teams.away.id);
        if (!homeTeamId || !awayTeamId || homeTeamId === awayTeamId) {
          ctx.error(`Match ${item.fixture.id} ignoré : équipes introuvables.`);
          return [];
        }
        return [fixtureToRow(item, { competitionId: competition.id, homeTeamId, awayTeamId }, originalKickoff.get(item.fixture.id), ctx.now)];
      });

      for (const batch of chunk(rows, 200)) {
        const { error } = await ctx.db.from("fixtures").upsert(batch, { onConflict: "api_fixture_id" });
        if (error) throw new Error(`enregistrement des matchs : ${error.message}`);
      }
      ctx.processed(rows.length);
      upcomingByCompetition[competition.name] = rows.filter((row) => row.kickoff_at > ctx.now.toISOString()).length;
    },
    (competition) => {
      if (competition.current_season) return true;
      ctx.error(`${competition.name} : saison en cours inconnue (lancer sync-competitions).`);
      return false;
    },
  );
  ctx.details.upcomingByCompetition = upcomingByCompetition;
}

// ----------------------------------------------------------------------------
// sync-standings : classements (1 appel / compétition qui en a un)
// ----------------------------------------------------------------------------
export async function syncStandings(ctx: SyncContext): Promise<void> {
  await forEachCompetition(
    ctx,
    "sync-standings",
    async (competition) => {
      const result = await ctx.api.get(
        "/standings",
        { league: competition.api_league_id, season: competition.current_season! },
        z.array(standingsItemSchema),
      );
      const { rows, skipped } = standingRowsFromApi(result.data);
      if (skipped > 0) ctx.error(`${competition.name} : ${skipped} ligne(s) de classement sans équipe ignorée(s).`);
      if (rows.length === 0) return;

      const teamIds = await ensureTeams(ctx.db, rows.map((row) => row.team), competition.category === "international");
      const records = rows.flatMap((row) => {
        const teamId = teamIds.get(row.team.id);
        if (!teamId) return [];
        return [standingToRow(row, { competitionId: competition.id, teamId, season: competition.current_season!, groupName: row.group ?? "" })];
      });

      const { error } = await ctx.db
        .from("standings")
        .upsert(records, { onConflict: "competition_id,season,group_name,team_id" });
      if (error) throw new Error(`enregistrement : ${error.message}`);
      ctx.processed(records.length);
    },
    (competition) => Boolean(competition.current_season) && hasStandings(competition),
  );
}

// ----------------------------------------------------------------------------
// sync-results : matchs commencés depuis moins de 4 h et non terminés (1 appel / 20 matchs)
// ----------------------------------------------------------------------------
export const RESULTS_LOOKBACK_HOURS = 4;
export const RESULTS_BATCH_SIZE = 20;

export async function syncResults(ctx: SyncContext): Promise<void> {
  const since = new Date(ctx.now.getTime() - RESULTS_LOOKBACK_HOURS * 3600 * 1000).toISOString();
  const finalStatuses = [...FINISHED_STATUSES, ...NOT_PLAYED_STATUSES];

  const { data: fixtures, error } = await ctx.db
    .from("fixtures")
    .select("id, api_fixture_id")
    .gte("kickoff_at", since)
    .lte("kickoff_at", ctx.now.toISOString())
    .not("status_short", "in", `(${finalStatuses.join(",")})`);
  if (error) throw new Error(`lecture des matchs en cours : ${error.message}`);

  ctx.details.inProgress = fixtures?.length ?? 0;
  // Aucun match en cours : sortie immédiate, sans aucun appel API.
  if (!fixtures || fixtures.length === 0) return;

  for (const batch of chunk(fixtures.map((f) => f.api_fixture_id), RESULTS_BATCH_SIZE)) {
    if (outOfTime(ctx, `${batch.length} matchs`)) break;
    try {
      const result = await ctx.api.get("/fixtures", { ids: batch.join("-") }, z.array(fixtureItemSchema));
      for (const item of result.data) {
        const { error: updateError } = await ctx.db
          .from("fixtures")
          .update(fixtureResultUpdate(item, ctx.now))
          .eq("api_fixture_id", item.fixture.id);
        if (updateError) ctx.error(`Match ${item.fixture.id} : ${updateError.message}`);
        else ctx.processed(1);
      }
    } catch (error) {
      if ((error as Error).name === "BudgetExceededError") throw error;
      ctx.error(`Lot ${batch[0]}… : ${(error as Error).message}`);
    }
  }
}
