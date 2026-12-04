import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupDatabase, backupFileName, pruneBackups } from './backup';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ffp-backup-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('backupFileName', () => {
  it('uses a sortable UTC timestamp', () => {
    expect(backupFileName(new Date('2026-12-04T03:07:09Z'))).toBe('ffp-20261204-030709.db');
  });
});

describe('backupDatabase', () => {
  it('writes a copy that opens and holds the same rows', async () => {
    const source = new Database(':memory:');
    source.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES ('a'), ('b');");

    const file = await backupDatabase(source, dir, new Date('2026-12-04T03:00:00Z'));

    const copy = new Database(file, { readonly: true });
    expect(copy.prepare('SELECT v FROM t ORDER BY id').all()).toEqual([{ v: 'a' }, { v: 'b' }]);
    copy.close();
    source.close();
  });

  it('creates the backup folder when it is missing', async () => {
    const source = new Database(':memory:');
    const file = await backupDatabase(source, join(dir, 'nested', 'deeper'), new Date('2026-12-04T03:00:00Z'));
    expect(file.endsWith('ffp-20261204-030000.db')).toBe(true);
    source.close();
  });
});

describe('pruneBackups', () => {
  const make = (name: string, ageDays: number): void => {
    const path = join(dir, name);
    writeFileSync(path, 'x');
    const when = new Date(Date.UTC(2026, 11, 20) - ageDays * 86_400_000);
    utimesSync(path, when, when);
  };

  it('keeps the newest files and deletes the rest', () => {
    make('ffp-20261201-030000.db', 3);
    make('ffp-20261202-030000.db', 2);
    make('ffp-20261203-030000.db', 1);

    const removed = pruneBackups(dir, 2);

    expect(removed).toEqual(['ffp-20261201-030000.db']);
    expect(readdirSync(dir).sort()).toEqual(['ffp-20261202-030000.db', 'ffp-20261203-030000.db']);
  });

  it('never touches files that are not backups', () => {
    writeFileSync(join(dir, 'notes.txt'), 'keep me');
    make('ffp-20261201-030000.db', 1);
    pruneBackups(dir, 0);
    expect(readdirSync(dir)).toEqual(['notes.txt']);
  });

  it('does nothing when the folder does not exist', () => {
    expect(pruneBackups(join(dir, 'missing'), 3)).toEqual([]);
  });
});
