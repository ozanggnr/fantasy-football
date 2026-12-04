import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { matchdayScores } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
import { createLeagueAs, inHours, joinLeagueAs, registerUser, seedMatchday, type TestUser } from '../../test/seed';

let ctx: TestContext;
let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
let leagueId: number;
let md1: number;
let md2: number;

beforeEach(async () => {
  ctx = await createTestContext();
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  carol = await registerUser(ctx, 'carol');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  await joinLeagueAs(ctx, carol, league.inviteCode, 'Carol FC');
  leagueId = league.id;
  md1 = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-100), status: 'finished' });
  md2 = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(-50), status: 'finished' });
});

afterEach(async () => {
  await ctx.close();
});

function putScore(matchdayId: number, user: TestUser, points: number, league = leagueId): void {
  const breakdown = { noLineup: false, formation: '4-4-2', total: points, players: [], substitutions: [], captainId: null };
  ctx.database.db.insert(matchdayScores).values({ leagueId: league, userId: user.id, matchdayId, points, breakdown }).run();
}

const get = (user: TestUser, path: string, league = leagueId) =>
  ctx.app.inject({ method: 'GET', url: `/api/leagues/${league}${path}`, headers: { cookie: user.cookie } });

describe('GET /api/leagues/:id/leaderboard', () => {
  it('adds up each manager over all scored matchdays, best first', async () => {
    putScore(md1, alice, 40);
    putScore(md1, bob, 55);
    putScore(md1, carol, 10);
    putScore(md2, alice, 30);
    putScore(md2, bob, 10);
    putScore(md2, carol, 5);

    const body = (await get(alice, '/leaderboard')).json();

    expect(body.standings.map((r: { teamName: string; total: number; rank: number }) => [r.rank, r.teamName, r.total])).toEqual([
      [1, 'Alice FC', 70],
      [2, 'Bob FC', 65],
      [3, 'Carol FC', 15],
    ]);
  });

  it('shows how many matchdays each manager has been scored in and their latest result', async () => {
    putScore(md1, alice, 40);
    putScore(md2, alice, 30);
    putScore(md1, bob, 55);

    const { standings } = (await get(alice, '/leaderboard')).json();
    const byName = Object.fromEntries(standings.map((r: { teamName: string }) => [r.teamName, r]));

    expect(byName['Alice FC']).toMatchObject({ total: 70, matchdaysScored: 2, lastMatchdayPoints: 30 });
    expect(byName['Bob FC']).toMatchObject({ total: 55, matchdaysScored: 1, lastMatchdayPoints: null });
  });

  it('lists every manager, including those with no score yet', async () => {
    putScore(md1, alice, 10);
    const { standings } = (await get(bob, '/leaderboard')).json();
    expect(standings).toHaveLength(3);
    expect(standings.find((r: { teamName: string }) => r.teamName === 'Carol FC')).toMatchObject({ total: 0, matchdaysScored: 0 });
  });

  it('gives tied managers the same rank and skips the next one', async () => {
    putScore(md1, alice, 20);
    putScore(md1, bob, 20);
    putScore(md1, carol, 5);
    const { standings } = (await get(alice, '/leaderboard')).json();
    expect(standings.map((r: { rank: number }) => r.rank)).toEqual([1, 1, 3]);
  });

  it('lists the scored matchdays in order', async () => {
    putScore(md2, alice, 1);
    putScore(md1, alice, 1);
    const { scoredMatchdays } = (await get(alice, '/leaderboard')).json();
    expect(scoredMatchdays).toEqual([
      { id: md1, round: 'Round 1' },
      { id: md2, round: 'Round 2' },
    ]);
  });

  it('is empty-but-valid before anything is scored', async () => {
    const body = (await get(alice, '/leaderboard')).json();
    expect(body.scoredMatchdays).toEqual([]);
    expect(body.standings.every((r: { total: number }) => r.total === 0)).toBe(true);
  });

  it('requires a session and league membership', async () => {
    const anonymous = await ctx.app.inject({ method: 'GET', url: `/api/leagues/${leagueId}/leaderboard` });
    expect(anonymous.statusCode).toBe(401);
    const outsider = await registerUser(ctx, 'dave');
    expect((await get(outsider, '/leaderboard')).statusCode).toBe(404);
  });
});

describe('GET /api/leagues/:id/matchdays/:matchdayId/scores', () => {
  it('ranks the managers for one matchday and includes each breakdown', async () => {
    putScore(md1, alice, 40);
    putScore(md1, bob, 55);
    putScore(md1, carol, 10);

    const res = await get(alice, `/matchdays/${md1}/scores`);

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.matchday).toMatchObject({ id: md1, round: 'Round 1', status: 'finished' });
    expect(body.table.map((r: { rank: number; teamName: string; points: number }) => [r.rank, r.teamName, r.points])).toEqual([
      [1, 'Bob FC', 55],
      [2, 'Alice FC', 40],
      [3, 'Carol FC', 10],
    ]);
    expect(body.table[0].breakdown).toMatchObject({ formation: '4-4-2', noLineup: false });
  });

  it('shares the rank on a tie', async () => {
    putScore(md1, alice, 30);
    putScore(md1, bob, 30);
    const { table } = (await get(alice, `/matchdays/${md1}/scores`)).json();
    expect(table.map((r: { rank: number }) => r.rank)).toEqual([1, 1]);
  });

  it('answers 404 for a matchday that has no scores yet', async () => {
    const res = await get(alice, `/matchdays/${md2}/scores`);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('matchday_not_scored');
  });

  it('answers 404 for an unknown matchday', async () => {
    expect((await get(alice, '/matchdays/9999/scores')).statusCode).toBe(404);
  });

  it('rejects a bad matchday id with 400', async () => {
    expect((await get(alice, '/matchdays/abc/scores')).statusCode).toBe(400);
  });

  it('never shows another league its scores', async () => {
    const dave = await registerUser(ctx, 'dave');
    const other = await createLeagueAs(ctx, dave, 'Dave FC');
    putScore(md1, alice, 40);
    putScore(md1, dave, 99, other.id);

    const mine = (await get(alice, `/matchdays/${md1}/scores`)).json();
    expect(mine.table.map((r: { teamName: string }) => r.teamName)).toEqual(['Alice FC']);
    expect((await get(dave, `/matchdays/${md1}/scores`, other.id)).json().table).toHaveLength(1);
  });

  it('requires league membership', async () => {
    putScore(md1, alice, 40);
    const outsider = await registerUser(ctx, 'dave');
    expect((await get(outsider, `/matchdays/${md1}/scores`)).statusCode).toBe(404);
  });
});
