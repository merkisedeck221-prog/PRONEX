import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fixtureStatisticsItemSchema } from "@/lib/api-football/schemas";
import statsFixture from "@/tests/fixtures/api-football/fixture-statistics.json";
import liveFixture from "@/tests/fixtures/api-football/fixtures-live.json";
import oddsFixture from "@/tests/fixtures/api-football/odds-live.json";
import shared from "@/tests/fixtures/live-settlement-cases.json";
import { liveEventSignature, liveEventsFromApi, liveOddsFromApi, liveStatsFromApi, type LiveStats } from "./convert";
import { couponText, COUPON_DISCLAIMER } from "./coupon-text";
import { allowedNumbers, checkExplanation, templateExplanation, type LineFacts } from "./explain";
import { detectGoals, snapshotScores } from "./goals";
import { isValidLiveSelection, LIVE_MARKETS, liveSelectionLabel, totalLine, type LiveMarket } from "./markets";
import { displayProbability, minutesLeft, pickCandidate, remainingIntensity, runLiveModel, type LiveState } from "./model";
import { liveFixtureItemSchema, liveOddsItemSchema, type LiveFixtureItem } from "./schemas";
import { liveLineOutcome } from "./settle";
import { isGeneratable, minuteLabel, type LiveMatchView } from "./types";

describe("résolution des lignes live (table partagée TypeScript ↔ SQL)", () => {
  it.each(shared.cases)("$market $selection sur $home-$away → $expected", (c) => {
    expect(liveLineOutcome(c.market as LiveMarket, c.selection, c.home, c.away)).toBe(c.expected);
  });

  it("sélection de buts mal formée : pas de résultat", () => {
    expect(liveLineOutcome("TOTAL_GOALS", "OVER_2", 3, 0)).toBeNull();
  });
});

describe("marchés", () => {
  it("valide les sélections comme la contrainte SQL", () => {
    expect(isValidLiveSelection("RESULT", "X")).toBe(true);
    expect(isValidLiveSelection("RESULT", "1X")).toBe(false);
    expect(isValidLiveSelection("DOUBLE_CHANCE", "12")).toBe(true);
    expect(isValidLiveSelection("BTTS", "YES")).toBe(true);
    expect(isValidLiveSelection("TOTAL_GOALS", "UNDER_3.5")).toBe(true);
    expect(isValidLiveSelection("TOTAL_GOALS", "OVER_10.5")).toBe(false);
    expect(totalLine("OVER_2.5")).toBe(2.5);
    expect(LIVE_MARKETS).toHaveLength(4);
  });

  it("libellés français", () => {
    expect(liveSelectionLabel("RESULT", "1", "Lyon", "Nice")).toBe("Victoire Lyon");
    expect(liveSelectionLabel("DOUBLE_CHANCE", "X2", "Lyon", "Nice")).toBe("Nul ou Nice");
    expect(liveSelectionLabel("TOTAL_GOALS", "UNDER_3.5", "Lyon", "Nice")).toBe("Moins de 3,5 buts dans le match");
    expect(liveSelectionLabel("BTTS", "NO", "Lyon", "Nice")).toBe("Les deux équipes marquent : non");
  });
});

// ----------------------------------------------------------------------------
// Conversion des réponses d'API-Football (réponses réelles enregistrées)
// ----------------------------------------------------------------------------
function item(events: LiveFixtureItem["events"], goals = { home: 2, away: 1 }): LiveFixtureItem {
  return {
    fixture: { id: 1, status: { short: "2H", elapsed: 67, extra: null } },
    teams: { home: { id: 10 }, away: { id: 20 } },
    goals,
    events,
  };
}

describe("direct : /fixtures?live=all", () => {
  it("la réponse réelle enregistrée passe le schéma", () => {
    const parsed = z.array(liveFixtureItemSchema).parse(liveFixture.response);
    expect(parsed[0]?.fixture.status.short).toBe("1H");
    expect(liveEventsFromApi(parsed[0]!)).toEqual([]);
  });

  it("garde les buts et cartons rouges, ignore penalty manqué, jaunes et remplacements", () => {
    const events = liveEventsFromApi(
      item([
        { time: { elapsed: 12, extra: null }, team: { id: 10 }, player: { id: 1, name: "A. Buteur" }, type: "Goal", detail: "Normal Goal" },
        { time: { elapsed: 30, extra: null }, team: { id: 20 }, player: { id: 2, name: "B. Jaune" }, type: "Card", detail: "Yellow Card" },
        { time: { elapsed: 45, extra: 2 }, team: { id: 20 }, player: { id: 3, name: "C. Péno" }, type: "Goal", detail: "Penalty" },
        { time: { elapsed: 50, extra: null }, team: { id: 10 }, player: { id: 4, name: "D. Raté" }, type: "Goal", detail: "Missed Penalty" },
        { time: { elapsed: 55, extra: null }, team: { id: 20 }, player: { id: 5, name: "E. Rouge" }, type: "Card", detail: "Red Card" },
        { time: { elapsed: 60, extra: null }, team: { id: 10 }, player: null, type: "subst", detail: "Substitution 1" },
        { time: { elapsed: 66, extra: null }, team: { id: 10 }, player: { id: 6, name: "F. Csc" }, type: "Goal", detail: "Own Goal" },
        { time: { elapsed: 70, extra: null }, team: { id: 99 }, player: { id: 7, name: "Inconnu" }, type: "Goal", detail: "Normal Goal" },
        { time: { elapsed: null, extra: null }, team: { id: 10 }, player: { id: 8, name: "Sans minute" }, type: "Goal", detail: "Normal Goal" },
      ]),
    );
    expect(events.map((e) => [e.kind, e.minute, e.team_side, e.player_name])).toEqual([
      ["goal", 12, "home", "A. Buteur"],
      ["penalty_goal", 45, "away", "C. Péno"],
      ["red_card", 55, "away", "E. Rouge"],
      ["own_goal", 66, "home", "F. Csc"],
    ]);
    expect(events[1]?.extra_minute).toBe(2);
  });

  it("l'empreinte change avec le score ou un but annulé", () => {
    const ev = liveEventsFromApi(item([{ time: { elapsed: 12, extra: null }, team: { id: 10 }, player: { name: "A" }, type: "Goal", detail: "Normal Goal" }]));
    const base = liveEventSignature(1, 0, ev);
    expect(liveEventSignature(1, 0, ev)).toBe(base);
    expect(liveEventSignature(2, 0, ev)).not.toBe(base);
    expect(liveEventSignature(0, 0, [])).not.toBe(base);
  });
});

describe("statistiques et cotes en direct", () => {
  it("statistiques : tirs cadrés, possession, cartons rouges ; null si une équipe manque", () => {
    const items = z.array(fixtureStatisticsItemSchema).parse(statsFixture.response);
    const stats = liveStatsFromApi(items, 463, 442);
    expect(stats).not.toBeNull();
    expect(typeof stats!.home.shotsOnTarget).toBe("number");
    expect(liveStatsFromApi(items, 463, 1)).toBeNull();
    expect(liveStatsFromApi([], 463, 442)).toBeNull();
  });

  it("cotes réelles : 1N2, double chance, BTTS et lignes de buts en ,5 uniquement", () => {
    const parsed = z.array(liveOddsItemSchema).parse(oddsFixture.response);
    const odds = liveOddsFromApi(parsed[0]);
    expect(odds["RESULT:1"]).toBe(2.625);
    expect(odds["RESULT:X"]).toBe(2.875);
    expect(odds["DOUBLE_CHANCE:1X"]).toBe(1.4);
    expect(odds["DOUBLE_CHANCE:X2"]).toBe(1.444);
    expect(odds["BTTS:YES"]).toBe(2.5);
    expect(odds["TOTAL_GOALS:OVER_1.5"]).toBe(1.615);
    expect(Object.keys(odds).every((k) => /^(RESULT|DOUBLE_CHANCE|BTTS|TOTAL_GOALS):/.test(k))).toBe(true);
  });

  it("marché bloqué ou cote suspendue : aucune cote", () => {
    const parsed = z.array(liveOddsItemSchema).parse(oddsFixture.response)[0]!;
    expect(liveOddsFromApi({ ...parsed, status: { blocked: true } })).toEqual({});
    const suspended = { ...parsed, status: {}, odds: parsed.odds.map((m) => ({ ...m, values: m.values.map((v) => ({ ...v, suspended: true })) })) };
    expect(liveOddsFromApi(suspended)).toEqual({});
    expect(liveOddsFromApi(undefined)).toEqual({});
  });
});

// ----------------------------------------------------------------------------
// Modèle
// ----------------------------------------------------------------------------
const baseState: LiveState = {
  status: "2H",
  elapsed: 60,
  extra: null,
  goalsHome: 1,
  goalsAway: 0,
  redHome: 0,
  redAway: 0,
  stats: null,
  odds: {},
};

function prob(state: LiveState, market: LiveMarket, selection: string): number {
  return runLiveModel(state).candidates.find((c) => c.market === market && c.selection === selection)!.probability;
}

describe("modèle de probabilité", () => {
  it("temps restant du temps réglementaire", () => {
    expect(minutesLeft("1H", 10, null)).toBe(35 + 2 + 45 + 4);
    expect(minutesLeft("HT", 45, null)).toBe(49);
    expect(minutesLeft("2H", 80, null)).toBe(14);
    expect(minutesLeft("2H", 90, 3)).toBe(1);
    expect(minutesLeft("ET", 100, null)).toBe(0);
  });

  it("les probabilités du 1N2 somment à 1 et la double chance est cohérente", () => {
    const r = runLiveModel(baseState);
    const sum = ["1", "X", "2"].reduce((acc, s) => acc + prob(baseState, "RESULT", s), 0);
    expect(sum).toBeCloseTo(1, 6);
    expect(prob(baseState, "DOUBLE_CHANCE", "1X")).toBeCloseTo(prob(baseState, "RESULT", "1") + prob(baseState, "RESULT", "X"), 6);
    expect(r.minutesLeft).toBe(34);
  });

  it("plus le temps passe, plus le score acquis pèse", () => {
    const early = prob({ ...baseState, elapsed: 50 }, "RESULT", "1");
    const late = prob({ ...baseState, elapsed: 88 }, "RESULT", "1");
    expect(late).toBeGreaterThan(early);
    expect(late).toBeGreaterThan(0.85);
  });

  it("un carton rouge pour l'équipe qui mène réduit sa probabilité de victoire", () => {
    expect(prob({ ...baseState, redHome: 1 }, "RESULT", "1")).toBeLessThan(prob(baseState, "RESULT", "1"));
    const i = remainingIntensity({ ...baseState, redHome: 1 });
    const j = remainingIntensity(baseState);
    expect(i.home).toBeLessThan(j.home);
    expect(i.away).toBeGreaterThan(j.away);
  });

  it("des tirs cadrés en nombre augmentent la probabilité d'autres buts", () => {
    const stats: LiveStats = {
      home: { shotsOnTarget: 9, shots: 18, possession: 60, corners: 7, redCards: 0, xg: null },
      away: { shotsOnTarget: 5, shots: 10, possession: 40, corners: 3, redCards: 0, xg: null },
    };
    expect(prob({ ...baseState, stats }, "TOTAL_GOALS", "OVER_1.5")).toBeGreaterThan(prob(baseState, "TOTAL_GOALS", "OVER_1.5"));
  });

  it("ne propose jamais une ligne de buts déjà décidée ni BTTS quand les deux ont marqué", () => {
    const r = runLiveModel({ ...baseState, goalsHome: 2, goalsAway: 1 });
    expect(r.candidates.some((c) => c.selection === "OVER_2.5")).toBe(false);
    expect(r.candidates.some((c) => c.selection === "OVER_3.5")).toBe(true);
    expect(r.candidates.some((c) => c.market === "BTTS")).toBe(false);
  });

  it("choix : la meilleure valeur avec cote, sinon le plus probable entre 55 et 90 %", () => {
    const c = (market: LiveMarket, selection: string, probability: number, odd: number | null = null) => ({ market, selection, probability, odd });
    expect(pickCandidate([c("RESULT", "1", 0.6, 2), c("RESULT", "X", 0.7, 1.2), c("BTTS", "NO", 0.95)]).selection).toBe("1");
    expect(pickCandidate([c("RESULT", "1", 0.6), c("RESULT", "X", 0.7), c("BTTS", "NO", 0.95)]).selection).toBe("X");
    expect(pickCandidate([c("BTTS", "NO", 0.95), c("BTTS", "YES", 0.05)]).selection).toBe("NO");
    expect(pickCandidate([c("BTTS", "NO", 0.99), c("BTTS", "YES", 0.01)]).selection).toBe("YES");
  });

  it("cote reprise du direct quand elle existe", () => {
    const r = runLiveModel({ ...baseState, odds: { "RESULT:1": 1.5 } });
    expect(r.candidates.find((x) => x.selection === "1")?.odd).toBe(1.5);
    expect(r.candidates.find((x) => x.selection === "X")?.odd).toBeNull();
  });

  it("probabilité affichée entre 1 et 99 %", () => {
    expect(displayProbability(1)).toBe(99);
    expect(displayProbability(0)).toBe(1);
    expect(displayProbability(0.634)).toBe(63);
  });
});

// ----------------------------------------------------------------------------
// Explications
// ----------------------------------------------------------------------------
const facts: LineFacts = {
  key: "1",
  home: "Lyon",
  away: "Nice",
  minute: 60,
  status: "2H",
  goalsHome: 1,
  goalsAway: 0,
  minutesLeft: 34,
  redHome: 0,
  redAway: 1,
  stats: {
    home: { shotsOnTarget: 6, shots: 12, possession: 58, corners: 5, redCards: 0, xg: null },
    away: { shotsOnTarget: 2, shots: 7, possession: 42, corners: 2, redCards: 1, xg: null },
  },
  pickLabel: "Plus de 1,5 buts dans le match",
  probability: 64,
};

describe("explications", () => {
  it("accepte une phrase qui ne cite que des faits fournis", () => {
    const text = "Lyon mène 1-0 à la 60e minute avec 6 tirs cadrés contre 2, et Nice joue à 10 : un 2e but est probable.";
    expect(allowedNumbers(facts).has("1.5")).toBe(true);
    expect(checkExplanation(text, facts)).toBe(text.replace(/\s+/g, " "));
  });

  it("rejette un nombre inventé, une promesse de gain ou un texte vide", () => {
    expect(checkExplanation("Lyon a déjà tiré 14 fois au but et va marquer encore une fois.", facts)).toBeNull();
    expect(checkExplanation("Lyon mène 2-0, un troisième but arrive bientôt sans aucun doute.", facts)).toBeNull();
    expect(checkExplanation("Pari garanti : Lyon domine complètement ce match de bout en bout.", facts)).toBeNull();
    expect(checkExplanation("court", facts)).toBeNull();
    expect(checkExplanation(42, facts)).toBeNull();
  });

  it("le texte de repli ne cite que les faits (et le dit si les statistiques manquent)", () => {
    const t = templateExplanation(facts);
    expect(checkExplanation(t, facts)).not.toBeNull();
    expect(t).toContain("Tirs cadrés : 6-2.");
    expect(t).toContain("Nice est réduit à 10.");
    expect(templateExplanation({ ...facts, stats: null })).toContain("Statistiques en direct indisponibles");
    expect(templateExplanation({ ...facts, status: "HT", minute: 45 })).toMatch(/^À la mi-temps/);
  });
});

// ----------------------------------------------------------------------------
// Coupon copié, buts, affichage
// ----------------------------------------------------------------------------
describe("texte du coupon", () => {
  it("lignes numérotées, cote combinée si toutes les cotes existent, avertissements", () => {
    const line = {
      home: "Lyon",
      away: "Nice",
      scoreHome: 1,
      scoreAway: 0,
      minute: 60,
      pickLabel: "Victoire Lyon",
      probability: 71,
      odd: 1.5,
      explanation: "Lyon domine.",
      stale: false,
    };
    const text = couponText([line, { ...line, home: "Rennes", away: "Lens", odd: 2, stale: true }], new Date("2026-12-08T20:00:00Z"), "Africa/Porto-Novo");
    expect(text).toContain("Coupon live PRONEX AI — 08/12/2026 21:00");
    expect(text).toContain("1. Lyon 1-0 Nice (60')");
    expect(text).toContain("→ Victoire Lyon · 71 % · cote indicative 1,50");
    expect(text).toContain("Cote combinée indicative : 3,00");
    expect(text).toContain("Périmée");
    expect(text.endsWith(COUPON_DISCLAIMER)).toBe(true);
    expect(couponText([{ ...line, odd: null }], new Date(), "UTC")).not.toContain("combinée");
  });
});

function view(id: number, h: number, a: number, events: LiveMatchView["events"] = []): LiveMatchView {
  return {
    fixtureId: id,
    competition: "Ligue 1",
    home: { name: "Lyon", logo: null },
    away: { name: "Nice", logo: null },
    status: "2H",
    elapsed: 70,
    extra: null,
    goalsHome: h,
    goalsAway: a,
    isLive: true,
    eventVersion: 0,
    updatedAt: "",
    events,
  };
}

describe("détection des buts", () => {
  it("signale une hausse du score avec le buteur fourni par l'API", () => {
    const prev = snapshotScores([view(1, 0, 0), view(2, 1, 1)]);
    const goals = detectGoals(prev, [
      view(1, 1, 0, [{ kind: "goal", minute: 70, extraMinute: null, side: "home", player: "A. Buteur" }]),
      view(2, 1, 1),
      view(3, 2, 0),
    ]);
    expect(goals).toEqual([{ fixtureId: 1, side: "home", team: "Lyon", scorer: "A. Buteur", score: "Lyon 1-0 Nice" }]);
  });

  it("un but annulé (baisse du score) ne déclenche rien ; buteur inconnu = null", () => {
    expect(detectGoals(snapshotScores([view(1, 1, 0)]), [view(1, 0, 0)])).toEqual([]);
    expect(detectGoals(snapshotScores([view(1, 0, 0)]), [view(1, 0, 1)])[0]?.scorer).toBeNull();
  });

  it("minute affichée et ouverture du générateur", () => {
    expect(minuteLabel({ status: "2H", elapsed: 90, extra: 3, isLive: true })).toBe("90+3'");
    expect(minuteLabel({ status: "HT", elapsed: 45, extra: null, isLive: true })).toBe("MT");
    expect(minuteLabel({ status: "2H", elapsed: 90, extra: null, isLive: false })).toBe("Terminé");
    expect(isGeneratable({ status: "ET", isLive: true })).toBe(false);
    expect(isGeneratable({ status: "1H", isLive: true })).toBe(true);
  });
});
