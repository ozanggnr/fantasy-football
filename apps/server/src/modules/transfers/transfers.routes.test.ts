import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { players, matchdays } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  joinLeagueAs,
  lineup442Payload,
  registerUser,
  seedMatchday,
  seedPlayers,
  squadFromPool,
  updatePlayers,
  type PlayerIds,
  type TestUser,
} from '../../test/seed';

let ctx: TestContext;
let pool: PlayerIds;
let alice: TestUser;
let bob: TestUser;
let leagueId: number;
let s: number[];
let matchdayId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  leagueId = league.id;
  s = squadFromPool(pool, 0);
  giveSquad(ctx, leagueId, alice.id, s);
  giveSquad(ctx, leagueId, bob.id, squadFromPool(pool, 1));
  matchdayId = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
});

afterEach(async () => {
  await ctx.close();
});

const at = (i: number): number => s[i] as number;
/** Unowned players: nobody's squad uses these indices. */
const free = {
  GK: () => pool.GK[4] as number,
  DEF: (n = 0) => pool.DEF[10 + n] as number,
  MID: (n = 0) => pool.MID[10 + n] as number,
  FWD: (n = 0) => pool.FWD[6 + n] as number,
};

const transfer = (user: TestUser, outPlayerId: number, inPlayerId: number) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/leagues/${leagueId}/transfers`,
    headers: { cookie: user.cookie },
    payload: { outPlayerId, inPlayerId },
  });

const info = (user: TestUser) =>
  ctx.app.inject({ method: 'GET', url: `/api/leagues/${leagueId}/transfers`, headers: { cookie: user.cookie } });

const lineup = async (user: TestUser) =>
  (await ctx.app.inject({ method: 'GET', url: `/api/leagues/${leagueId}/lineup`, headers: { cookie: user.cookie } })).json();

const saveLineup = (user: TestUser, payload: object) =>
  ctx.app.inject({ method: 'PUT', url: `/api/leagues/${leagueId}/lineup`, headers: { cookie: user.cookie }, payload });

const ownerOf = (playerId: number): number | undefined =>
  (
    ctx.database.sqlite
      .prepare('SELECT user_id AS u FROM squad_players WHERE league_id = ? AND player_id = ?')
      .get(leagueId, playerId) as { u: number } | undefined
  )?.u;

describe('budget and club limit on transfers', () => {
  it('rejects a swap that costs more than the money left', async () => {
    updatePlayers(ctx, [free.DEF()], { price: 500 }); // squad costs 750; 750 - 50 + 500 = 1200
    const res = await transfer(alice, at(2), free.DEF());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('budget_exceeded');
    expect(ownerOf(at(2))).toBe(alice.id);
  });

  it('allows a swap that lands exactly on the budget', async () => {
    updatePlayers(ctx, [free.DEF()], { price: 300 }); // 750 - 50 + 300 = 1000
    expect((await transfer(alice, at(2), free.DEF())).statusCode).toBe(201);
  });

  it('frees money by swapping for a cheaper player', async () => {
    updatePlayers(ctx, [at(2)], { price: 400 }); // squad now costs 750 - 50 + 400 = 1100
    updatePlayers(ctx, [free.DEF()], { price: 100 });
    expect((await transfer(alice, at(2), free.DEF())).statusCode).toBe(201); // 1100 - 400 + 100 = 800
    updatePlayers(ctx, [free.DEF(1)], { price: 250 });
    expect((await transfer(alice, at(3), free.DEF(1))).statusCode).toBe(201); // 800 - 50 + 250 = 1000
  });

  it('rejects a swap that brings a fifth player from one club', async () => {
    updatePlayers(ctx, [at(0), at(2), at(3), at(7), free.DEF()], { club: 'Arsenal' });
    const res = await transfer(alice, at(4), free.DEF());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('club_limit');
  });

  it('allows swapping a player of a full club for another from that club', async () => {
    updatePlayers(ctx, [at(0), at(2), at(3), at(7), free.DEF()], { club: 'Arsenal' });
    expect((await transfer(alice, at(2), free.DEF())).statusCode).toBe(201);
  });
});

describe('POST /api/leagues/:id/transfers', () => {
  it('swaps a squad player for a free agent of the same position', async () => {
    const res = await transfer(alice, at(2), free.DEF());
    expect(res.statusCode).toBe(201);
    const ids = res.json().squad.map((p: { id: number }) => p.id);
    expect(ids).toContain(free.DEF());
    expect(ids).not.toContain(at(2));
    expect(ids).toHaveLength(15);
    expect(ownerOf(at(2))).toBeUndefined();
    expect(ownerOf(free.DEF())).toBe(alice.id);
  });

  it('reports the allowance used', async () => {
    const res = await transfer(alice, at(2), free.DEF());
    expect(res.json().allowance).toEqual({ limit: 2, used: 1, remaining: 1 });
  });

  it('requires a session and league membership', async () => {
    const anon = await ctx.app.inject({ method: 'POST', url: `/api/leagues/${leagueId}/transfers`, payload: {} });
    expect(anon.statusCode).toBe(401);
    const outsider = await registerUser(ctx, 'carol');
    expect((await transfer(outsider, at(2), free.DEF())).statusCode).toBe(404);
  });

  it('rejects swapping a player for himself with 400', async () => {
    expect((await transfer(alice, at(2), at(2))).statusCode).toBe(400);
  });

  it.each([
    ['bringing in a different position', () => [at(2), free.MID()], 'position_mismatch'],
    ['bringing in a player another manager owns', () => [at(2), pool.DEF[5] as number], 'player_taken'],
    ['giving away a player you do not own', () => [pool.DEF[5] as number, free.DEF()], 'not_your_player'],
    ['bringing in a player you already own', () => [at(2), at(3)], 'already_owned'],
  ])('refuses %s', async (_label, ids, code) => {
    const [out, incoming] = ids();
    const res = await transfer(alice, out as number, incoming as number);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe(code);
  });

  it('404s an unknown incoming player and refuses an inactive one', async () => {
    expect((await transfer(alice, at(2), 99999)).json().error.code).toBe('player_not_found');
    ctx.database.db.update(players).set({ active: false }).where(eq(players.id, free.DEF())).run();
    expect((await transfer(alice, at(2), free.DEF())).json().error.code).toBe('player_unavailable');
  });

  it('allows two transfers per matchday and refuses the third', async () => {
    expect((await transfer(alice, at(2), free.DEF(0))).statusCode).toBe(201);
    expect((await transfer(alice, at(3), free.DEF(1))).statusCode).toBe(201);
    const third = await transfer(alice, at(4), free.DEF(2));
    expect(third.statusCode).toBe(409);
    expect(third.json().error.code).toBe('transfer_limit');
    expect(ownerOf(at(4))).toBe(alice.id);
  });

  it('counts each manager separately and resets on the next matchday', async () => {
    await transfer(alice, at(2), free.DEF(0));
    await transfer(alice, at(3), free.DEF(1));
    expect((await transfer(bob, pool.DEF[5] as number, free.DEF(2))).statusCode).toBe(201);

    ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, matchdayId)).run();
    seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });
    expect((await transfer(alice, at(4), free.DEF(3))).statusCode).toBe(201);
  });

  it('is refused once the matchday is locked, and when no matchday exists', async () => {
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1), status: 'live' }).where(eq(matchdays.id, matchdayId)).run();
    const locked = await transfer(alice, at(2), free.DEF());
    expect(locked.json().error.code).toBe('matchday_locked');

    ctx.database.db.delete(matchdays).where(eq(matchdays.id, matchdayId)).run();
    expect((await transfer(alice, at(2), free.DEF())).json().error.code).toBe('no_matchday');
  });

  it('with two managers racing for one free agent, exactly one gets him', async () => {
    const target = free.DEF();
    const results = await Promise.all([transfer(alice, at(2), target), transfer(bob, pool.DEF[5] as number, target)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });
});

describe('transfers and lineups', () => {
  it('puts the new player into the same slot, and as captain when the captain is swapped', async () => {
    await saveLineup(alice, lineup442Payload(s));
    await transfer(alice, at(12), free.FWD()); // at(12) is captain
    const body = await lineup(alice);
    expect(body.source).toBe('saved');
    expect(body.lineup.starters[9].id).toBe(free.FWD());
    expect(body.lineup.captainId).toBe(free.FWD());
    expect(body.lineup.confirmedAt).not.toBeNull();
  });

  it('swaps a bench player in place too', async () => {
    await saveLineup(alice, lineup442Payload(s));
    await transfer(alice, at(6), free.DEF()); // at(6) is bench slot 2
    const body = await lineup(alice);
    expect(body.lineup.bench[1].id).toBe(free.DEF());
  });

  it('adjusts the lineup that would carry over, without rewriting the finished matchday', async () => {
    await saveLineup(alice, lineup442Payload(s));
    ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, matchdayId)).run();
    const second = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });

    await transfer(alice, at(2), free.DEF());

    const body = await lineup(alice);
    expect(body.matchday.id).toBe(second);
    expect(body.source).toBe('saved');
    expect(body.lineup.starters[1].id).toBe(free.DEF());
    expect(body.lineup.confirmedAt).not.toBeNull();

    const old = ctx.database.sqlite
      .prepare(
        'SELECT lp.player_id AS id FROM lineup_players lp JOIN lineups l ON l.id = lp.lineup_id WHERE l.matchday_id = ? AND lp.role = ? AND lp.slot = 1',
      )
      .get(matchdayId, 'starter') as { id: number };
    expect(old.id).toBe(at(2));
  });

  it('leaves a manager without a lineup untouched', async () => {
    await transfer(alice, at(2), free.DEF());
    expect((await lineup(alice)).source).toBe('none');
  });
});

describe('GET /api/leagues/:id/transfers', () => {
  it('shows the allowance and this matchday transfers', async () => {
    await transfer(alice, at(2), free.DEF());
    const body = (await info(alice)).json();
    expect(body.matchday.id).toBe(matchdayId);
    expect(body.allowance).toEqual({ limit: 2, used: 1, remaining: 1 });
    expect(body.transfers).toHaveLength(1);
    expect(body.transfers[0]).toMatchObject({ out: { id: at(2) }, in: { id: free.DEF() } });
  });

  it('only shows the caller transfers', async () => {
    await transfer(alice, at(2), free.DEF());
    expect((await info(bob)).json().transfers).toEqual([]);
  });

  it('404s non-members', async () => {
    const outsider = await registerUser(ctx, 'carol');
    expect((await info(outsider)).statusCode).toBe(404);
  });
});
