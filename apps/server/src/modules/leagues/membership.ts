import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { leagueMembers, leagues } from '../../db/schema';
import { notFound } from '../../lib/errors';

/** Params shape shared by every `/api/leagues/:id/...` route. */
export const leagueParams = z.object({ id: z.coerce.number().int().positive() });

export interface MemberContext {
  leagueId: number;
  season: string;
  userId: number;
  teamName: string;
  formation: string;
}

/**
 * The caller's membership in a league. Non-members get the same 404 as a league that does not exist,
 * so league ids cannot be probed.
 */
export function requireMember(db: Pick<Db, 'select'>, userId: number, leagueId: number): MemberContext {
  const row = db
    .select({
      leagueId: leagues.id,
      season: leagues.season,
      userId: leagueMembers.userId,
      teamName: leagueMembers.teamName,
      formation: leagueMembers.formation,
    })
    .from(leagueMembers)
    .innerJoin(leagues, eq(leagues.id, leagueMembers.leagueId))
    .where(and(eq(leagueMembers.leagueId, leagueId), eq(leagueMembers.userId, userId)))
    .get();
  if (!row) throw notFound('league_not_found', 'League not found');
  return row;
}

/** Every manager in every league of a season. Scoring and lineup freezing work through all of them. */
export function listSeasonMembers(db: Pick<Db, 'select'>, season: string): Array<{ leagueId: number; userId: number }> {
  return db
    .select({ leagueId: leagueMembers.leagueId, userId: leagueMembers.userId })
    .from(leagueMembers)
    .innerJoin(leagues, eq(leagues.id, leagueMembers.leagueId))
    .where(eq(leagues.season, season))
    .all();
}
