import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { matchdays } from '../db/schema';
import { createTestContext, type TestContext } from '../test/helpers';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  joinLeagueAs,
  lineup442Payload,
  registerUser,
  seedFixture,
  seedMatchday,
  seedPlayers,
  seedStats,
  squadFromPool,
  type TestUser,
} from '../test/seed';
import { runClockTick } from './clock-tick';

let ctx: TestContext;
let alice: TestUser;
let bob: TestUser;
let leagueId: number;
let squad: number[];
let md1: number;
const logger = { info: vi.fn() };

beforeEach(async () => {
  logger.info.mockClear();
  ctx = await createTestContext();
  const pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  leagueId = league.id;
  squad = squadFromPool(pool, 0);
  giveSquad(ctx, leagueId, alice.id, squad);
  md1 = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
  await ctx.app.inject({
    method: 'PUT',
    url: `/api/leagues/${leagueId}/lineup`,
    headers: { cookie: alice.cookie },
    payload: lineup442Payload(squad),
  });
});

afterEach(async () => {
  await ctx.close();
});

const status = (id: number): string =>
  (ctx.database.sqlite.prepare('SELECT status FROM matchdays WHERE id = ?').get(id) as { status: string }).status;

const scoreRows = (id: number): number =>
  (ctx.database.sqlite.prepare('SELECT COUNT(*) AS n FROM matchday_scores WHERE matchday_id = ?').get(id) as { n: number }).n;

const lock = (id: number): void => {
  ctx.database.db.update(matchdays).set({ lockAt: inHours(-4), firstKickoff: inHours(-4) }).where(eq(matchdays.id, id)).run();
};

/** Time has passed: the matchday locked and its only fixture finished, with stats synced. */
function playMatchday(id: number): void {
  lock(id);
  const fixture = seedFixture(ctx, id);
  for (const playerId of squad) seedStats(ctx, fixture, playerId);
}

describe('runClockTick', () => {
  it('moves a played matchday to finished and scores it in the same tick', () => {
    playMatchday(md1);
    runClockTick(ctx.database.db, new Date(), logger);

    expect(status(md1)).toBe('finished');
    expect(scoreRows(md1)).toBe(2);
    expect(logger.info).toHaveBeenCalledWith({ matchdays: [md1] }, 'scored matchdays');
  });

  it('does not score twice', () => {
    playMatchday(md1);
    runClockTick(ctx.database.db, new Date(), logger);
    logger.info.mockClear();
    runClockTick(ctx.database.db, new Date(), logger);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('waits when the final whistle has gone but stats have not arrived', () => {
    lock(md1);
    seedFixture(ctx, md1);
    runClockTick(ctx.database.db, new Date(), logger);
    expect(status(md1)).toBe('finished');
    expect(scoreRows(md1)).toBe(0);
  });

  it('freezes the carried lineup once the next matchday locks', () => {
    playMatchday(md1);
    runClockTick(ctx.database.db, new Date(), logger);
    const md2 = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(-1), status: 'live' });

    runClockTick(ctx.database.db, new Date(), logger);

    const frozen = ctx.database.sqlite
      .prepare('SELECT COUNT(*) AS n FROM lineups WHERE matchday_id = ? AND user_id = ?')
      .get(md2, alice.id) as { n: number };
    expect(frozen.n).toBe(1);
  });

  it('expires pending trade offers at lock', () => {
    ctx.database.sqlite
      .prepare("INSERT INTO trade_offers (league_id, matchday_id, from_user_id, to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
      .run(leagueId, md1, alice.id, bob.id, Date.now());
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1) }).where(eq(matchdays.id, md1)).run();

    runClockTick(ctx.database.db, new Date(), logger);

    expect(logger.info).toHaveBeenCalledWith({ expired: 1 }, 'expired trade offers at lock');
  });
});
