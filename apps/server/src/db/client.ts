import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export const BUSY_TIMEOUT_MS = 5000;

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenedDb {
  readonly db: Db;
  readonly sqlite: Database.Database;
  close(): void;
}

const MIGRATIONS_FOLDER = new URL('./migrations', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/**
 * Open the SQLite file with the pragmas the app relies on:
 * WAL for concurrent reads, foreign keys enforced, busy_timeout so writers queue instead of failing.
 * Pass ':memory:' for tests.
 */
export function openDb(path: string): OpenedDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
  const db = drizzle(sqlite, { schema });
  return { db, sqlite, close: () => sqlite.close() };
}

/** Apply drizzle migrations (includes the custom trigger migration). */
export function runMigrations(opened: OpenedDb): void {
  migrate(opened.db, { migrationsFolder: MIGRATIONS_FOLDER });
}
