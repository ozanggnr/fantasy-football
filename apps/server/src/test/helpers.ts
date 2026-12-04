import { openDb, runMigrations, type OpenedDb } from '../db/client';
import { buildApp, type BuiltApp } from '../app';
import type { ApiFootballSource } from '../integrations/apifootball/client';

export interface TestContext {
  app: BuiltApp;
  database: OpenedDb;
  close(): Promise<void>;
}

/** Fresh migrated in-memory database plus a Fastify app wired to it. Rate limiting off unless asked. */
export async function createTestContext(
  options: { rateLimit?: boolean; adminUsernames?: string[]; apiFootball?: ApiFootballSource } = {},
): Promise<TestContext> {
  const database = openDb(':memory:');
  runMigrations(database);
  const app = buildApp({
    db: database.db,
    rateLimit: options.rateLimit ?? false,
    adminUsernames: options.adminUsernames,
    apiFootball: options.apiFootball,
  });
  await app.ready();
  return {
    app,
    database,
    close: async () => {
      await app.close();
      database.close();
    },
  };
}

/** Extract the session cookie pair ("ffp_session=...") from a response, or throw. */
export function sessionCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
  const match = /ffp_session=[^;]+/.exec(raw);
  if (!match) throw new Error('no ffp_session cookie in response');
  return match[0];
}
