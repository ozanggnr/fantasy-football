import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { matchdays } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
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
  type StatsOverride,
  type TestUser,
} from '../../test/seed';
import { isReadyToScore, scoreFinishedMatchdays, scoreMatchday } from './service';

let ctx: TestContext;
let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
let leagueId: number;
let inviteCode: string;
/** Squads laid out by squadFromPool: GK 0-1, DEF 2-6, MID 7-11, FWD 12-14. Lineup captain is index 12, vice 7. */
let a: number[];
let b: number[];
let md1: number;

beforeEach(async () => {
  ctx = await createTestContext();
  const pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  carol = await registerUser(ctx, 'carol');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  await joinLeagueAs(ctx, carol, league.inviteCode, 'Carol FC');
  leagueId = league.id;
  inviteCode = league.inviteCode;
  a = squadFromPool(pool, 0);
  b = squadFromPool(pool, 1);
  giveSquad(ctx, leagueId, alice.id, a);
  giveSquad(ctx, leagueId, bob.id, b);
  md1 = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
  await save(alice, lineup442Payload(a));
  await save(bob, lineup442Payload(b));
});

afterEach(async () => {
  await ctx.close();
});

const A = (i: number): number => a[i] as number;
const B = (i: number): number => b[i] as number;

const save = (user: TestUser, payload: object) =>
  ctx.app.inject({ method: 'PUT', url: `/api/leagues/${leagueId}/lineup`, headers: { cookie: user.cookie }, payload });

const finish = (matchdayId: number): void => {
  ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, matchdayId)).run();
};

/** Everyone in both squads plays 90 minutes in this fixture, except where `over` says otherwise. */
function playEveryone(fixtureId: number, over: Record<number, StatsOverride> = {}): void {
  for (const playerId of [...a, ...b]) seedStats(ctx, fixtureId, playerId, over[playerId] ?? {});
}

/** md1 finished with one fully played fixture. */
function finishedMatchday(over: Record<number, StatsOverride> = {}): { fixture: number } {
  const fixture = seedFixture(ctx, md1);
  playEveryone(fixture, over);
  finish(md1);
  return { fixture };
}

interface ScoreRow {
  points: number;
  breakdown: { noLineup: boolean; formation: string | null; captainId: number | null; players: Array<{ playerId: number; role: string }> };
}

function scoreOf(user: TestUser, matchdayId = md1): ScoreRow | undefined {
  const row = ctx.database.sqlite
    .prepare('SELECT points, breakdown FROM matchday_scores WHERE league_id = ? AND user_id = ? AND matchday_id = ?')
    .get(leagueId, user.id, matchdayId) as { points: number; breakdown: string } | undefined;
  return row && { points: row.points, breakdown: JSON.parse(row.breakdown) };
}

const rowCount = (): number =>
  (ctx.database.sqlite.prepare('SELECT COUNT(*) AS n FROM matchday_scores WHERE matchday_id = ?').get(md1) as { n: number }).n;

describe('scoreMatchday', () => {
  it('scores every manager from their confirmed lineup, captain doubled', () => {
    finishedMatchday({ [B(12)]: { goals: 1 } });
    expect(scoreMatchday(ctx.database.db, md1, new Date())).toBe(3);

    expect(scoreOf(alice)?.points).toBe(11 * 2 + 2);
    expect(scoreOf(bob)?.points).toBe(11 * 2 + 4 + 6); // FWD goal 4 on top of 2, and the captain's base 6 counted twice
  });

  it('stores a per-player breakdown for the matchday screen', () => {
    finishedMatchday();
    scoreMatchday(ctx.database.db, md1, new Date());
    const { breakdown } = scoreOf(alice) as ScoreRow;
    expect(breakdown).toMatchObject({ noLineup: false, formation: '4-4-2', captainId: A(12) });
    expect(breakdown.players).toHaveLength(15);
  });

  it('gives a manager without any lineup zero points and says so', () => {
    finishedMatchday();
    scoreMatchday(ctx.database.db, md1, new Date());
    expect(scoreOf(carol)).toMatchObject({ points: 0, breakdown: { noLineup: true, players: [] } });
  });

  it('substitutes a starter who did not play with the bench player', () => {
    finishedMatchday({ [A(3)]: { minutes: 0 }, [A(6)]: { goals: 1 } });
    scoreMatchday(ctx.database.db, md1, new Date());
    // ten starters: nine at 2 plus the captain at 4, then the DEF substitute scores 2 + 6
    expect(scoreOf(alice)?.points).toBe(9 * 2 + 4 + 8);
    const roles = Object.fromEntries((scoreOf(alice) as ScoreRow).breakdown.players.map((p) => [p.playerId, p.role]));
    expect(roles[A(3)]).toBe('sub_out');
    expect(roles[A(6)]).toBe('sub_in');
  });

  it('treats a starter with no stats row at all as not having played', () => {
    const fixture = seedFixture(ctx, md1);
    for (const playerId of [...a, ...b]) if (playerId !== A(3)) seedStats(ctx, fixture, playerId);
    finish(md1);
    scoreMatchday(ctx.database.db, md1, new Date());
    const roles = Object.fromEntries((scoreOf(alice) as ScoreRow).breakdown.players.map((p) => [p.playerId, p.role]));
    expect(roles[A(3)]).toBe('sub_out');
  });

  it('uses the last confirmed lineup for a matchday the manager skipped', () => {
    finishedMatchday();
    const md2 = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(-1), status: 'finished' });
    playEveryone(seedFixture(ctx, md2));

    scoreMatchday(ctx.database.db, md2, new Date());

    expect(scoreOf(alice, md2)?.points).toBe(11 * 2 + 2);
    expect(scoreOf(carol, md2)?.breakdown.noLineup).toBe(true);
  });

  it('replaces the stored score when run again, without adding rows', () => {
    const { fixture } = finishedMatchday();
    scoreMatchday(ctx.database.db, md1, new Date());
    expect(scoreOf(alice)?.points).toBe(24);

    ctx.database.sqlite.prepare('UPDATE player_stats SET override_points = 10 WHERE fixture_id = ? AND player_id = ?').run(fixture, A(12));
    scoreMatchday(ctx.database.db, md1, new Date());

    expect(scoreOf(alice)?.points).toBe(10 * 2 + 10 * 2); // ten starters at 2, captain override 10 doubled
    expect(rowCount()).toBe(3);
  });

  it('does not change a result when a manager loses a player after the matchday', () => {
    finishedMatchday();
    scoreMatchday(ctx.database.db, md1, new Date());
    ctx.database.sqlite.prepare('DELETE FROM squad_players WHERE league_id = ? AND player_id = ?').run(leagueId, A(2));

    scoreMatchday(ctx.database.db, md1, new Date());

    expect(scoreOf(alice)?.points).toBe(24);
  });

  it('writes nothing for an unknown matchday', () => {
    expect(scoreMatchday(ctx.database.db, 9999, new Date())).toBe(0);
  });
});

describe('isReadyToScore', () => {
  it('is false until the matchday is finished', () => {
    playEveryone(seedFixture(ctx, md1));
    expect(isReadyToScore(ctx.database.db, md1)).toBe(false);
  });

  it('is false while a final fixture has no stats yet', () => {
    seedFixture(ctx, md1);
    finish(md1);
    expect(isReadyToScore(ctx.database.db, md1)).toBe(false);
  });

  it('is true once every final fixture has stats', () => {
    finishedMatchday();
    expect(isReadyToScore(ctx.database.db, md1)).toBe(true);
  });

  it('does not wait for a postponed fixture, which has no stats to come', () => {
    finishedMatchday();
    seedFixture(ctx, md1, 'PST');
    expect(isReadyToScore(ctx.database.db, md1)).toBe(true);
  });

  it('is false for an unknown matchday', () => {
    expect(isReadyToScore(ctx.database.db, 9999)).toBe(false);
  });
});

describe('scoreFinishedMatchdays', () => {
  it('scores a ready matchday once and then leaves it alone', () => {
    finishedMatchday();
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([md1]);
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([]);
  });

  it('waits for stats', () => {
    seedFixture(ctx, md1);
    finish(md1);
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([]);
    expect(rowCount()).toBe(0);
  });

  it('scores again after the stats changed, for example an admin override', () => {
    finishedMatchday();
    scoreFinishedMatchdays(ctx.database.db, new Date());
    ctx.database.sqlite.prepare('UPDATE player_stats SET override_points = 3, updated_at = ?').run(Date.now() + 60_000);
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([md1]);
  });

  it('scores a manager who joined after the matchday was scored', async () => {
    finishedMatchday();
    scoreFinishedMatchdays(ctx.database.db, new Date());
    const dave = await registerUser(ctx, 'dave');
    await joinLeagueAs(ctx, dave, inviteCode, 'Dave FC');
    // the league is capped at 5 managers, so four is fine
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([md1]);
    expect(scoreOf(dave)?.breakdown.noLineup).toBe(true);
  });

  it('skips matchdays that are not finished', () => {
    playEveryone(seedFixture(ctx, md1));
    expect(scoreFinishedMatchdays(ctx.database.db, new Date())).toEqual([]);
  });
});
