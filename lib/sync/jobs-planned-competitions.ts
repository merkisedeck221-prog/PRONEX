import "server-only";

import { z } from "zod";
import { leagueToCompetitionUpdate, slugify } from "@/lib/api-football/convert";
import { leagueItemSchema, type LeagueItem } from "@/lib/api-football/schemas";
import type { SyncContext } from "./runner";

/**
 * verify-competitions (09/12/2026, demande du porteur) : ajoute le championnat
 * du Bénin et les principales coupes nationales, UNIQUEMENT après vérification
 * par /leagues. Une compétition n'est enregistrée et activée que si l'API la
 * connaît, avec le bon pays, un nom attendu et une saison en cours. Sinon elle
 * est signalée dans le journal (sync_runs.details) et rien n'est écrit.
 *
 * Tâche manuelle, jamais planifiée : `select private.invoke_sync_job('verify-competitions')`.
 * Idempotente : une compétition déjà enregistrée n'est pas modifiée.
 * Coût : 1 appel par coupe + 1 recherche par pays pour le Bénin (8 appels).
 */

export type PlannedCompetition = {
  /** Identifiant API-Football présumé, vérifié avant toute écriture. */
  apiLeagueId: number;
  /** Pays tel que renvoyé par API-Football. */
  country: string;
  /** Le nom renvoyé doit contenir l'un de ces fragments (sans casse ni accents). */
  nameIncludes: string[];
  /** Nom affiché (français). */
  displayName: string;
  sortOrder: number;
};

/** Coupes nationales principales (ordre d'affichage juste après les compétitions de tête). */
export const PLANNED_CUPS: readonly PlannedCompetition[] = [
  { apiLeagueId: 45, country: "England", nameIncludes: ["fa cup"], displayName: "FA Cup", sortOrder: 131 },
  { apiLeagueId: 48, country: "England", nameIncludes: ["league cup", "carabao", "efl cup"], displayName: "Coupe de la Ligue anglaise", sortOrder: 132 },
  { apiLeagueId: 66, country: "France", nameIncludes: ["coupe de france"], displayName: "Coupe de France", sortOrder: 133 },
  { apiLeagueId: 143, country: "Spain", nameIncludes: ["copa del rey"], displayName: "Coupe du Roi", sortOrder: 134 },
  { apiLeagueId: 137, country: "Italy", nameIncludes: ["coppa italia"], displayName: "Coupe d'Italie", sortOrder: 135 },
  { apiLeagueId: 81, country: "Germany", nameIncludes: ["dfb pokal", "dfb-pokal"], displayName: "Coupe d'Allemagne", sortOrder: 136 },
  { apiLeagueId: 504, country: "Saudi-Arabia", nameIncludes: ["king"], displayName: "Coupe du Roi (Arabie saoudite)", sortOrder: 137 },
];

/** Championnat du Bénin : identifiant inconnu à l'avance, recherché par pays. */
export const BENIN = { country: "Benin", displayName: "Championnat National (Bénin)", sortOrder: 138 } as const;

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Vérification pure : la réponse /leagues correspond-elle à la compétition attendue ? */
export function checkPlannedLeague(planned: PlannedCompetition, item: LeagueItem | undefined): { ok: true } | { ok: false; reason: string } {
  if (!item) return { ok: false, reason: "inconnue d'API-Football" };
  if (item.league.id !== planned.apiLeagueId) return { ok: false, reason: `identifiant renvoyé ${item.league.id}` };
  const country = item.country?.name ?? "";
  if (normalize(country) !== normalize(planned.country)) return { ok: false, reason: `pays renvoyé « ${country} »` };
  const name = normalize(item.league.name);
  if (!planned.nameIncludes.some((part) => name.includes(normalize(part)))) return { ok: false, reason: `nom renvoyé « ${item.league.name} »` };
  if (!leagueToCompetitionUpdate(item).current_season) return { ok: false, reason: "aucune saison en cours" };
  return { ok: true };
}

/**
 * Championnat de première division d'un pays parmi les résultats /leagues?country= :
 * type « League » avec saison en cours ; à défaut d'indice, le plus petit identifiant
 * (API-Football numérote la première division avant les suivantes).
 */
export function pickTopDivision(items: readonly LeagueItem[]): LeagueItem | null {
  const leagues = items.filter((item) => item.league.type.toLowerCase() === "league" && leagueToCompetitionUpdate(item).current_season);
  if (leagues.length === 0) return null;
  const firstTier = leagues.filter((item) => /\b(1|pro|premier|elite|national 1|ligue 1)\b/i.test(item.league.name));
  return [...(firstTier.length > 0 ? firstTier : leagues)].sort((a, b) => a.league.id - b.league.id)[0];
}

async function insertCompetition(ctx: SyncContext, item: LeagueItem, displayName: string, sortOrder: number): Promise<string> {
  const { data: existing } = await ctx.db.from("competitions").select("id, name, is_active").eq("api_league_id", item.league.id).maybeSingle();
  if (existing) return `déjà enregistrée (${existing.name}, ${existing.is_active ? "active" : "inactive"})`;

  const update = leagueToCompetitionUpdate(item);
  let slug = slugify(`${update.name}-${update.country ?? ""}`) || `competition-${item.league.id}`;
  const { data: taken } = await ctx.db.from("competitions").select("id").eq("slug", slug).maybeSingle();
  if (taken) slug = `${slug}-${item.league.id}`;
  const { error } = await ctx.db.from("competitions").insert({
    api_league_id: item.league.id,
    name: displayName,
    slug,
    category: "club_league",
    type: update.type,
    country: update.country,
    logo_url: update.logo_url,
    current_season: update.current_season,
    coverage: update.coverage,
    is_active: true,
    sort_order: sortOrder,
  });
  if (error) throw new Error(`enregistrement : ${error.message}`);
  ctx.processed(1);
  return `ajoutée et activée (API : « ${item.league.name} », saison ${update.current_season})`;
}

export async function verifyCompetitions(ctx: SyncContext): Promise<void> {
  const report: Record<string, string> = {};

  for (const planned of PLANNED_CUPS) {
    try {
      const result = await ctx.api.get("/leagues", { id: planned.apiLeagueId }, z.array(leagueItemSchema));
      const item = result.data[0];
      const check = checkPlannedLeague(planned, item);
      report[`${planned.displayName} (${planned.apiLeagueId})`] = check.ok
        ? await insertCompetition(ctx, item!, planned.displayName, planned.sortOrder)
        : `NON ajoutée : ${check.reason}`;
    } catch (error) {
      if ((error as Error).name === "BudgetExceededError") throw error;
      report[`${planned.displayName} (${planned.apiLeagueId})`] = `erreur : ${(error as Error).message}`;
    }
  }

  try {
    const result = await ctx.api.get("/leagues", { country: BENIN.country }, z.array(leagueItemSchema));
    ctx.details.beninLeagues = result.data.map((item) => ({
      id: item.league.id,
      name: item.league.name,
      type: item.league.type,
      currentSeason: leagueToCompetitionUpdate(item).current_season,
    }));
    const top = pickTopDivision(result.data);
    report[BENIN.displayName] =
      result.data.length === 0
        ? "NON ajoutée : API-Football ne couvre pas le Bénin"
        : top
          ? await insertCompetition(ctx, top, BENIN.displayName, BENIN.sortOrder)
          : "NON ajoutée : aucun championnat béninois avec une saison en cours";
  } catch (error) {
    if ((error as Error).name === "BudgetExceededError") throw error;
    report[BENIN.displayName] = `erreur : ${(error as Error).message}`;
  }

  ctx.details.report = report;
  for (const [name, outcome] of Object.entries(report)) {
    if (!outcome.startsWith("ajoutée") && !outcome.startsWith("déjà")) ctx.error(`${name} : ${outcome}`);
  }
}
