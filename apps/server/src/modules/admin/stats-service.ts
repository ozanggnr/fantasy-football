import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { fixtures, playerStats, players } from '../../db/schema';
import { notFound } from '../../lib/errors';

const count = z.number().int().min(0).max(200);

/** Fields an admin may set by hand. Omitted fields are left as they are. */
export const manualStatsSchema = z
  .object({
    minutes: z.number().int().min(0).max(150),
    goals: count,
    assists: count,
    cleanSheet: z.boolean(),
    saves: count,
    penaltiesSaved: count,
    penaltiesMissed: count,
    yellowCards: z.number().int().min(0).max(2),
    redCards: z.number().int().min(0).max(1),
    ownGoals: count,
    goalsConceded: count,
    /** Replaces the computed points for this player in this fixture. null clears it. */
    overridePoints: z.number().int().min(-50).max(100).nullable(),
  })
  .partial()
  .strict();

export type ManualStatsInput = z.infer<typeof manualStatsSchema>;

/**
 * Create or patch one player's stats row for a fixture. Only the given fields change.
 * Setting or clearing `overridePoints` also records (or clears) which admin did it.
 */
export function upsertManualStats(
  db: Db,
  ids: { fixtureId: number; playerId: number },
  input: ManualStatsInput,
  adminUserId: number,
): typeof playerStats.$inferSelect {
  return db.transaction(
    (tx) => {
      if (!tx.select({ id: fixtures.id }).from(fixtures).where(eq(fixtures.id, ids.fixtureId)).get()) {
        throw notFound('fixture_not_found', 'Fixture not found');
      }
      if (!tx.select({ id: players.id }).from(players).where(eq(players.id, ids.playerId)).get()) {
        throw notFound('player_not_found', 'Player not found');
      }

      const patch = {
        ...input,
        ...('overridePoints' in input ? { overrideByUserId: input.overridePoints === null ? null : adminUserId } : {}),
        updatedAt: new Date(),
      };
      const where = and(eq(playerStats.playerId, ids.playerId), eq(playerStats.fixtureId, ids.fixtureId));

      const exists = tx.select({ id: playerStats.playerId }).from(playerStats).where(where).get();
      if (exists) {
        tx.update(playerStats).set(patch).where(where).run();
      } else {
        tx.insert(playerStats).values({ ...patch, playerId: ids.playerId, fixtureId: ids.fixtureId }).run();
      }
      return tx.select().from(playerStats).where(where).get() as typeof playerStats.$inferSelect;
    },
    { behavior: 'immediate' },
  );
}
