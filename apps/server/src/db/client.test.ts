import { describe, expect, it, afterEach } from 'vitest';
import { openDb, runMigrations, type OpenedDb } from './client';

let opened: OpenedDb | undefined;

afterEach(() => {
  opened?.close();
  opened = undefined;
});

function migratedDb(): OpenedDb {
  opened = openDb(':memory:');
  runMigrations(opened);
  return opened;
}

describe('openDb pragmas', () => {
  it('enables foreign keys and sets busy timeout', () => {
    const { sqlite } = migratedDb();
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
  });
});

describe('runMigrations', () => {
  it('creates every table from the schema', () => {
    const { sqlite } = migratedDb();
    const names = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all() as string[];
    expect(names).toEqual(
      expect.arrayContaining(['users', 'leagues', 'league_members', 'squad_players', 'lineups', 'trade_offers']),
    );
  });

  it('installs the trigger migration (league cap and squad cap)', () => {
    const { sqlite } = migratedDb();
    const triggers = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .pluck()
      .all() as string[];
    expect(triggers).toEqual(expect.arrayContaining(['league_members_max', 'squad_players_max']));
  });

  it('is idempotent on a second run', () => {
    const db = migratedDb();
    expect(() => runMigrations(db)).not.toThrow();
  });
});
