import type { Db } from '../db/client';
import type { InjurySource } from '../integrations/apifootball/client';
import type { EventHub } from '../modules/events/hub';
import { checkInjuries, matchdaysDueForInjuryCheck, publishInjuryAlerts } from '../modules/injuries/service';

interface InjuryLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface InjuryJobDeps {
  db: Db;
  source: InjurySource;
  hub: EventHub;
  league: number;
  season: number;
  logger: InjuryLogger;
}

/** After a failed fetch, wait this long before asking again, so a plan or quota problem does not burn requests. */
export const INJURY_RETRY_AFTER_MS = 3 * 60 * 60 * 1000;

/**
 * The scheduled job: for every matchday now inside its last 24 hours before kickoff, fetch the injury list once,
 * store it and alert the managers it affects. A failure is logged and retried later, never thrown.
 */
export function createInjuryJob(deps: InjuryJobDeps): (now?: Date) => Promise<void> {
  const lastAttempt = new Map<number, number>();

  return async (now = new Date()) => {
    for (const matchday of matchdaysDueForInjuryCheck(deps.db, now)) {
      const previous = lastAttempt.get(matchday.id);
      if (previous !== undefined && now.getTime() - previous < INJURY_RETRY_AFTER_MS) continue;
      lastAttempt.set(matchday.id, now.getTime());

      try {
        const result = await checkInjuries(deps.db, deps.source, matchday, { league: deps.league, season: deps.season }, now);
        publishInjuryAlerts(deps.hub, result.alerts);
        deps.logger.info({ matchdayId: matchday.id, injured: result.injured, alerted: result.alerts.length }, 'checked injuries');
      } catch (error: unknown) {
        deps.logger.error({ err: error, matchdayId: matchday.id }, 'injury check failed; will retry');
      }
    }
  };
}
