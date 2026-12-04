import { Cron } from 'croner';
import type Database from 'better-sqlite3';
import { backupDatabase, pruneBackups } from './backup';
import type { Db } from '../db/client';
import type { ApiFootballSource, InjurySource } from '../integrations/apifootball/client';
import {
  fixturesNeedingStats,
  syncFixtureStats,
  syncFixtures,
  syncPlayers,
} from '../integrations/apifootball/sync';
import type { EventHub } from '../modules/events/hub';
import { runClockTick } from './clock-tick';
import { createInjuryJob } from './injury-check';

export interface JobLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface SchedulerOptions {
  db: Db;
  /** Calendar, results and squads. Without a source only the free, API-less status refresh runs. */
  source: ApiFootballSource | undefined;
  /** Where player statistics come from. Undefined when the calendar source has none: stats are then entered by an admin. */
  statsSource?: ApiFootballSource;
  /** Who is injured. Checked once per matchday, 24 hours before it starts. Needs `hub` to alert managers. */
  injurySource?: InjurySource;
  hub?: EventHub;
  league: number;
  season: number;
  logger: JobLogger;
  /** Nightly database copy. Omit to run no backups. */
  backup?: { sqlite: Database.Database; dir: string; keep: number };
}

/** Fixtures polled for stats per tick; keeps one tick well inside the free 100/day budget. */
const STATS_FIXTURES_PER_TICK = 3;

const SCHEDULES = {
  statusRefresh: '*/5 * * * *',
  statsPoll: '*/15 * * * *',
  injuryCheck: '*/30 * * * *',
  fixturesSync: '0 4 * * *',
  playersSync: '0 5 * * *',
  backup: '30 3 * * *',
} as const;

/** Start all background jobs. Returns a function that stops them. */
export function startScheduler(options: SchedulerOptions): () => void {
  const { db, source, logger } = options;
  const syncOptions = { league: options.league, season: options.season };

  /** One job's failure is logged and never stops the schedule or the process. */
  const safely = (name: string, job: () => Promise<void> | void) => async (): Promise<void> => {
    try {
      await job();
    } catch (error: unknown) {
      logger.error({ err: error, job: name }, 'scheduled job failed');
    }
  };

  const pollStats = async (api: ApiFootballSource): Promise<void> => {
    for (const fixture of fixturesNeedingStats(db).slice(0, STATS_FIXTURES_PER_TICK)) {
      const result = await syncFixtureStats(db, api, fixture.id);
      logger.info({ fixtureId: fixture.id, ...result }, 'synced fixture stats');
    }
  };

  /** Players and prices are stored once and stay. Only clubs with no players yet cost requests. */
  const syncMissingPlayers = async (): Promise<void> => {
    if (!source) return;
    logger.info(await syncPlayers(db, source, { ...syncOptions, skipKnownClubs: true }), 'synced missing players');
  };

  const jobs = [new Cron(SCHEDULES.statusRefresh, { protect: true }, safely('statusRefresh', () => runClockTick(db, new Date(), logger)))];

  const { backup } = options;
  if (backup) {
    jobs.push(
      new Cron(
        SCHEDULES.backup,
        { protect: true },
        safely('backup', async () => {
          const file = await backupDatabase(backup.sqlite, backup.dir, new Date());
          const removed = pruneBackups(backup.dir, backup.keep);
          logger.info({ file, pruned: removed.length }, 'database backed up');
        }),
      ),
    );
  }

  const { statsSource, injurySource, hub } = options;
  if (statsSource) {
    jobs.push(new Cron(SCHEDULES.statsPoll, { protect: true }, safely('statsPoll', () => pollStats(statsSource))));
  }
  if (injurySource && hub) {
    const checkInjuries = createInjuryJob({ db, source: injurySource, hub, league: options.league, season: options.season, logger });
    jobs.push(new Cron(SCHEDULES.injuryCheck, { protect: true }, safely('injuryCheck', () => checkInjuries())));
  }

  if (source) {
    const syncCalendar = async (): Promise<void> => {
      logger.info(await syncFixtures(db, source, syncOptions), 'synced fixtures');
    };
    jobs.push(
      new Cron(SCHEDULES.fixturesSync, { protect: true }, safely('fixturesSync', syncCalendar)),
      new Cron(SCHEDULES.playersSync, { protect: true }, safely('playersSync', syncMissingPlayers)),
    );
    // A fresh database gets its calendar and players right away instead of waiting for 04:00 and 05:00.
    // One after the other: the sources pace their own requests and do not expect two callers at once.
    void (async () => {
      await safely('fixturesSync', syncCalendar)();
      await safely('playersSync', syncMissingPlayers)();
    })();
  }

  return () => {
    for (const job of jobs) job.stop();
  };
}
