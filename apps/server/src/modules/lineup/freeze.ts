import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { lineups, matchdays } from '../../db/schema';
import { listSeasonMembers } from '../leagues/membership';
import { copyLineup } from './adjust';
import { findLineup, latestConfirmedBefore, stillOwned } from './service';

/**
 * Make a matchday's lineups final. A manager who did not confirm a lineup in time plays with the last
 * confirmed one: it is copied onto the matchday (keeping its confirmation time), replacing an unconfirmed
 * draft if there is one. Run it once the matchday has locked: nothing can change ownership after that
 * until the matchday ends, so the copy is exactly what was in force. Scoring then reads the stored rows
 * and later trades cannot change a past result. Returns how many lineups were created. Idempotent.
 */
export function freezeLineups(db: Db, matchdayId: number, now: Date): number {
  return db.transaction(
    (tx) => {
      const matchday = tx.select().from(matchdays).where(eq(matchdays.id, matchdayId)).get();
      if (!matchday) return 0;

      const members = listSeasonMembers(tx, matchday.season);

      let created = 0;
      for (const { leagueId, userId } of members) {
        const own = findLineup(tx, leagueId, userId, matchdayId);
        if (own?.confirmedAt) continue;

        const carried = latestConfirmedBefore(tx, leagueId, userId, matchday.sortOrder);
        if (!carried || !stillOwned(tx, carried.lineup)) continue;

        if (own) tx.delete(lineups).where(eq(lineups.id, own.id)).run();
        copyLineup(tx, carried.lineup, matchdayId, now);
        created += 1;
      }
      return created;
    },
    { behavior: 'immediate' },
  );
}
