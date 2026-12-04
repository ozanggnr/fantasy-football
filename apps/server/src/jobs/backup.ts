import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

const BACKUP_NAME = /^ffp-\d{8}-\d{6}\.db$/;

/** `ffp-20261204-030709.db`: UTC, so names sort oldest to newest. */
export function backupFileName(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `ffp-${stamp}.db`;
}

/**
 * Copy the live database with SQLite's online backup: safe while the app keeps writing,
 * and the copy is a consistent single file (no -wal sidecar to forget).
 */
export async function backupDatabase(sqlite: Database.Database, dir: string, now: Date): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupFileName(now));
  await sqlite.backup(file);
  return file;
}

/** Delete all but the newest `keep` backups. Only files named like a backup are ever touched. */
export function pruneBackups(dir: string, keep: number): string[] {
  if (!existsSync(dir)) return [];
  const backups = readdirSync(dir)
    .filter((name) => BACKUP_NAME.test(name))
    .sort();
  const doomed = backups.slice(0, Math.max(0, backups.length - keep));
  for (const name of doomed) rmSync(join(dir, name), { force: true });
  return doomed;
}
