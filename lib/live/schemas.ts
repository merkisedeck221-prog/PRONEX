import { z } from "zod";

/**
 * Réponses d'API-Football utilisées par le module Live, validées par Zod.
 *  - /fixtures?live=all : score, minute et événements (buts, cartons) des matchs en cours ;
 *  - /odds/live?fixture= : cotes en direct (un seul flux, sans bookmaker).
 */

const nullableNumber = z.number().nullish();
const nullableString = z.string().nullish();

export const liveEventSchema = z.object({
  time: z.object({ elapsed: nullableNumber, extra: nullableNumber }),
  team: z.object({ id: nullableNumber }).partial().nullish(),
  player: z.object({ id: nullableNumber, name: nullableString }).partial().nullish(),
  type: nullableString,
  detail: nullableString,
});
export type LiveApiEvent = z.infer<typeof liveEventSchema>;

export const liveFixtureItemSchema = z.object({
  fixture: z.object({
    id: z.number(),
    status: z.object({ short: z.string(), elapsed: nullableNumber, extra: nullableNumber.optional() }),
  }),
  teams: z.object({ home: z.object({ id: z.number() }), away: z.object({ id: z.number() }) }),
  goals: z.object({ home: nullableNumber, away: nullableNumber }),
  events: z.array(liveEventSchema).nullish(),
});
export type LiveFixtureItem = z.infer<typeof liveFixtureItemSchema>;

export const liveOddsItemSchema = z.object({
  fixture: z.object({ id: z.number() }),
  status: z.object({ stopped: z.boolean().nullish(), blocked: z.boolean().nullish(), finished: z.boolean().nullish() }).partial().nullish(),
  odds: z
    .array(
      z.object({
        id: z.number(),
        name: z.string(),
        values: z.array(
          z.object({
            value: z.string(),
            odd: z.string(),
            handicap: z.union([z.string(), z.number()]).nullish(),
            suspended: z.boolean().nullish(),
          }),
        ),
      }),
    )
    .default([]),
});
export type LiveOddsItem = z.infer<typeof liveOddsItemSchema>;
