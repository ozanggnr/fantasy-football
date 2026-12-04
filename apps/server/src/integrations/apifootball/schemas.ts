import { z } from 'zod';

/** Only the fields this app reads. API-Football returns much more; unknown keys are ignored. */

const teamRef = z.object({ id: z.number(), name: z.string() });
const optionalInt = z.number().nullish();

/** `errors` is `[]` when fine and a keyed object like `{ plan: "..." }` when not. */
export const apiErrorsSchema = z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]);

export const envelopeShape = z.object({ errors: apiErrorsSchema.optional() });

export function envelopeOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({ errors: apiErrorsSchema, response: z.array(item) });
}

export const fixtureItemSchema = z.object({
  fixture: z.object({ id: z.number(), date: z.string(), status: z.object({ short: z.string() }) }),
  league: z.object({ round: z.string() }),
  teams: z.object({ home: teamRef, away: teamRef }),
  goals: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
});

export const teamItemSchema = z.object({ team: teamRef });

export const squadItemSchema = z.object({
  team: teamRef,
  players: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      position: z.string().nullable(),
      photo: z.string().nullish(),
      /** Squad number; the API sends null for players without one. */
      number: z.number().int().nullish(),
    }),
  ),
});

export const fixturePlayersItemSchema = z.object({
  team: teamRef,
  players: z.array(
    z.object({
      player: z.object({ id: z.number(), name: z.string() }),
      statistics: z.array(
        z.object({
          games: z.object({ minutes: optionalInt, position: z.string().nullish() }),
          goals: z.object({ total: optionalInt, conceded: optionalInt, assists: optionalInt, saves: optionalInt }),
          cards: z.object({ yellow: optionalInt, red: optionalInt }),
          penalty: z.object({ missed: optionalInt, saved: optionalInt }),
        }),
      ),
    }),
  ),
});

/** One player who will miss a fixture. `type` is e.g. "Missing Fixture" or "Questionable". */
export const injuryItemSchema = z.object({
  player: z.object({ id: z.number(), name: z.string(), type: z.string().nullish(), reason: z.string().nullish() }),
  team: teamRef,
  fixture: z.object({ id: z.number(), date: z.string() }),
});

export type InjuryItem = z.infer<typeof injuryItemSchema>;
export type FixtureItem = z.infer<typeof fixtureItemSchema>;
export type TeamItem = z.infer<typeof teamItemSchema>;
export type SquadItem = z.infer<typeof squadItemSchema>;
export type FixturePlayersItem = z.infer<typeof fixturePlayersItemSchema>;
