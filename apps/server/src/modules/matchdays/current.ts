import { and, asc, eq, lte, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { matchdays } from '../../db/schema';

/** Db or a transaction handle: both can run these reads. */
type Reader = Pick<Db, 'select'>;

export type Matchday = typeof matchdays.$inferSelect;

/**
 * The matchday managers are currently building for: the earliest one that is not finished.
 * A live matchday stays current (and locked) until its last fixture settles.
 */
export function currentMatchday(db: Reader, season: string): Matchday | null {
  return (
    db
      .select()
      .from(matchdays)
      .where(and(eq(matchdays.season, season), ne(matchdays.status, 'finished')))
      .orderBy(asc(matchdays.sortOrder))
      .limit(1)
      .get() ?? null
  );
}

/**
 * Lineups, picks, transfers and trades are closed from lockAt on. Uses the clock, not the stored
 * status, so a lock never waits for the status refresh job. No matchday synced yet = open.
 */
export function isLocked(matchday: Pick<Matchday, 'lockAt'> | null, now: Date): boolean {
  return matchday !== null && now.getTime() >= matchday.lockAt.getTime();
}

/**
 * Matchdays that have locked but not finished, oldest first. Clock-based like `isLocked`.
 * Their lineups are final and can be frozen.
 */
export function lockedMatchdays(db: Reader, now: Date): Matchday[] {
  return db
    .select()
    .from(matchdays)
    .where(and(lte(matchdays.lockAt, now), ne(matchdays.status, 'finished')))
    .orderBy(asc(matchdays.sortOrder))
    .all();
}
