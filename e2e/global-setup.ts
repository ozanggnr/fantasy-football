import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const requireFromServer = createRequire(resolve(import.meta.dirname, '../apps/server/package.json'));

const BASE_PRICE = { GK: 45, DEF: 50, MID: 65, FWD: 75 } as const;
const POOL = { GK: 6, DEF: 10, MID: 10, FWD: 6 } as const;
const HOURS = 3_600_000;

/**
 * Seeds the e2e database with a player pool and an upcoming matchday. Runs after the server has started
 * (which creates the tables). Each player has its own club so no squad hits the four-per-club cap by accident.
 */
export default function globalSetup(): void {
  const Database = requireFromServer('better-sqlite3') as typeof import('better-sqlite3');
  const db = new Database(resolve(import.meta.dirname, '.tmp/e2e.db'));
  try {
    const insert = db.prepare(
      'INSERT INTO players (api_id, name, club, position, photo_url, shirt_number, price, active, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, 1, ?)',
    );
    let apiId = 9000;
    for (const [position, count] of Object.entries(POOL) as [keyof typeof POOL, number][]) {
      for (let i = 1; i <= count; i += 1) {
        apiId += 1;
        insert.run(apiId, `${position} Player${i}`, `Club ${apiId}`, position, i, BASE_PRICE[position], Date.now());
      }
    }
    const firstKickoff = Date.now() + 48 * HOURS;
    db.prepare(
      "INSERT INTO matchdays (season, round, sort_order, first_kickoff, lock_at, status) VALUES ('2026-27', 'League Stage - 1', 1, ?, ?, 'upcoming')",
    ).run(firstKickoff, firstKickoff - 30 * 60_000);
  } finally {
    db.close();
  }
}
