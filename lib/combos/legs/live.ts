import type { LiveOdds, LiveStats } from "@/lib/live/convert";
import { templateExplanation, type LineFacts } from "@/lib/live/explain";
import type { LiveMarket } from "@/lib/live/markets";
import { displayProbability, GENERATABLE_STATUSES, pickCandidate, runLiveModel, type Candidate } from "@/lib/live/model";
import { liveLabel, liveMarketFor } from "../markets";
import { CONFIDENCE_CAP_WITH_GAPS, CONFIDENCE_MAX, CONFIDENCE_MIN, type ComboRisk } from "../summary";
import { ComboLegError, type LegAlternative, type LegOutput } from "../types";

/**
 * Pronostic d'un match EN DIRECT : modèle statistique du module Live (lib/live/model.ts) ;
 * aucune probabilité n'est inventée par l'IA. L'explication est rédigée par le code à partir
 * des seuls faits (templateExplanation) : aucun appel à l'IA, donc réponse en moins d'une
 * seconde et coût nul.
 */

export interface LiveLegState {
  status: string;
  elapsed: number | null;
  extra: number | null;
  goalsHome: number;
  goalsAway: number;
  redHome: number;
  redAway: number;
  stats: LiveStats | null;
  odds: LiveOdds;
}

const clampInt = (n: number, min: number, max: number) => Math.min(Math.max(Math.round(n), min), max);

function riskFor(probability: number): ComboRisk {
  if (probability >= 70) return "low";
  if (probability >= 50) return "medium";
  return "high";
}

export function generateLiveLeg(state: LiveLegState, teams: { home: string; away: string }, forcedMarket: string | null): LegOutput {
  if (!(GENERATABLE_STATUSES as readonly string[]).includes(state.status)) {
    throw new ComboLegError("LIVE_CLOSED", "Le temps réglementaire est terminé ou interrompu.", false);
  }
  const model = runLiveModel(state);
  const forced: LiveMarket | null = liveMarketFor(forcedMarket);
  const pool = forced ? model.candidates.filter((c) => c.market === forced) : model.candidates;
  const pick: Candidate = pool.length ? pickCandidate(pool) : model.pick;
  const probability = displayProbability(pick.probability);

  // Alternative plus sûre : l'issue la plus probable au-dessus du pari (sous 97 %).
  const safer = model.candidates
    .filter((c) => c !== pick && c.probability > pick.probability && c.probability <= 0.97)
    .sort((a, b) => b.probability - a.probability)[0];
  const alternative: LegAlternative | null = safer
    ? {
        market: safer.market,
        selection: safer.selection,
        selectionLabel: liveLabel(safer.market, safer.selection, teams),
        probability: displayProbability(safer.probability),
      }
    : null;

  const gaps: string[] = [];
  if (!state.stats) gaps.push("statistiques en direct");
  // Confiance : plus élevée quand peu de temps reste et que les statistiques sont connues.
  let confidence = 45 + (state.stats ? 10 : -10) + (model.minutesLeft < 30 ? 15 : model.minutesLeft < 60 ? 5 : 0);
  confidence = clampInt(confidence, CONFIDENCE_MIN, CONFIDENCE_MAX);
  if (gaps.length) confidence = Math.min(confidence, CONFIDENCE_CAP_WITH_GAPS);

  const facts: LineFacts = {
    key: "leg",
    home: teams.home,
    away: teams.away,
    minute: state.elapsed,
    status: state.status,
    goalsHome: state.goalsHome,
    goalsAway: state.goalsAway,
    minutesLeft: model.minutesLeft,
    redHome: state.redHome,
    redAway: state.redAway,
    stats: state.stats,
    pickLabel: liveLabel(pick.market, pick.selection, teams),
    probability,
  };

  return {
    market: pick.market,
    selection: pick.selection,
    selectionLabel: facts.pickLabel,
    probability,
    confidence,
    risk: riskFor(probability),
    reasoning: templateExplanation(facts),
    alternative,
    dataGaps: gaps,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
  };
}
