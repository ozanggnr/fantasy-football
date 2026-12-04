import type { Db } from '../db/client';
import { refreshMatchdayStatuses } from '../integrations/apifootball/sync';
import { freezeLineups } from '../modules/lineup/freeze';
import { lockedMatchdays } from '../modules/matchdays/current';
import { scoreFinishedMatchdays } from '../modules/scoring/service';
import { expireLockedOffers } from '../modules/trades/service';

interface TickLogger {
  info(obj: object, msg: string): void;
}

/**
 * Everything that follows the clock rather than an API call, so it is free and runs every few minutes.
 * Order matters: statuses first, then lineups of locked matchdays are frozen, offers that can no longer
 * be accepted expire, and finally finished matchdays with all their stats are scored. The whole tick is
 * synchronous, so no trade or transfer can slip in between the status flip and the scoring.
 */
export function runClockTick(db: Db, now: Date, logger: TickLogger): void {
  refreshMatchdayStatuses(db, now);
  for (const matchday of lockedMatchdays(db, now)) freezeLineups(db, matchday.id, now);

  const expired = expireLockedOffers(db, now);
  if (expired > 0) logger.info({ expired }, 'expired trade offers at lock');

  const scored = scoreFinishedMatchdays(db, now);
  if (scored.length > 0) logger.info({ matchdays: scored }, 'scored matchdays');
}
