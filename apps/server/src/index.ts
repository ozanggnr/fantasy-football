import { resolve } from 'node:path';
import { loadEnv } from './env';
import { registerWebApp } from './web-app';
import { openDb, runMigrations } from './db/client';
import { buildApp } from './app';
import { ApiFootballClient } from './integrations/apifootball/client';
import { ApiFootballPool } from './integrations/apifootball/pool';
import { FootballDataClient } from './integrations/footballdata/client';
import { startScheduler } from './jobs/scheduler';

async function main(): Promise<void> {
  const env = loadEnv();
  const database = openDb(env.DATABASE_PATH);
  runMigrations(database);

  const apiFootball =
    env.API_FOOTBALL_KEYS.length > 0
      ? new ApiFootballPool(env.API_FOOTBALL_KEYS.map((apiKey) => new ApiFootballClient({ apiKey })))
      : undefined;
  // football-data.org, when its token is set, supplies the calendar, results and squads (free for the current
  // season). It has no player statistics, so stats then come from an admin; API-Football still reports injuries.
  const footballData =
    env.CALENDAR === 'football-data' && env.FOOTBALL_DATA_TOKEN
      ? new FootballDataClient({ token: env.FOOTBALL_DATA_TOKEN, competition: env.FOOTBALL_DATA_COMPETITION })
      : undefined;
  const calendarSource = footballData ?? apiFootball;
  const app = buildApp({
    db: database.db,
    logger: env.NODE_ENV !== 'test',
    trustProxy: env.TRUST_PROXY,
    // Off only under NODE_ENV=test (e2e registers many users from one address). Always on otherwise.
    rateLimit: env.NODE_ENV !== 'test',
    apiFootball: calendarSource,
    adminUsernames: env.ADMIN_USERNAMES,
    apiFootballLeague: env.API_FOOTBALL_LEAGUE_ID,
    apiFootballSeason: env.API_FOOTBALL_SEASON,
  });

  if (env.WEB_DIST_PATH) await registerWebApp(app, resolve(env.WEB_DIST_PATH));

  const stopScheduler =
    env.NODE_ENV === 'test'
      ? () => undefined
      : startScheduler({
          db: database.db,
          source: calendarSource,
          // API-Football ids only exist on API-Football fixtures, so stats are polled only when it is the calendar too.
          statsSource: footballData ? undefined : apiFootball,
          injurySource: apiFootball,
          hub: app.events,
          league: env.API_FOOTBALL_LEAGUE_ID,
          season: env.API_FOOTBALL_SEASON,
          logger: app.log,
          backup: { sqlite: database.sqlite, dir: env.BACKUP_DIR, keep: env.BACKUP_KEEP },
        });

  const close = (): void => {
    stopScheduler();
    void app.close().then(() => database.close());
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Startup failed: ${message}\n`);
  process.exit(1);
});
