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
  seedMatchday,
  seedPlayers,
  squadFromPool,
  updatePlayers,
  type PlayerIds,
  type TestUser,
} from '../../test/seed';
import { expireLockedOffers } from './service';

let ctx: TestContext;
let pool: PlayerIds;
let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
let leagueId: number;
/** a = Alice's squad, b = Bob's squad; both laid out GK 0-1, DEF 2-6, MID 7-11, FWD 12-14. */
let a: number[];
let b: number[];
let matchdayId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  carol = await registerUser(ctx, 'carol');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  await joinLeagueAs(ctx, carol, league.inviteCode, 'Carol FC');
  leagueId = league.id;
  a = squadFromPool(pool, 0);
  b = squadFromPool(pool, 1);
  giveSquad(ctx, leagueId, alice.id, a);
  giveSquad(ctx, leagueId, bob.id, b);
  matchdayId = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
});

afterEach(async () => {
  await ctx.close();
});

const A = (i: number): number => a[i] as number;
const B = (i: number): number => b[i] as number;

const call = (method: 'GET' | 'POST' | 'PUT', user: TestUser, path: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/leagues/${leagueId}${path}`,
    headers: { cookie: user.cookie },
    ...(payload ? { payload } : {}),
  });

const offer = (user: TestUser, toUser: TestUser, give: number[], receive: number[], extra: object = {}) =>
  call('POST', user, '/trades', { toUserId: toUser.id, give, receive, ...extra });

const sendDefSwap = async (): Promise<number> => (await offer(alice, bob, [A(2)], [B(2)])).json().offer.id;

const ownerOf = (playerId: number): number | undefined =>
  (
    ctx.database.sqlite
      .prepare('SELECT user_id AS u FROM squad_players WHERE league_id = ? AND player_id = ?')
      .get(leagueId, playerId) as { u: number } | undefined
  )?.u;

const statusOf = (offerId: number): string =>
  (ctx.database.sqlite.prepare('SELECT status FROM trade_offers WHERE id = ?').get(offerId) as { status: string }).status;

describe('POST /api/leagues/:id/trades', () => {
  it('creates a pending offer with both sides and team names', async () => {
    const res = await offer(alice, bob, [A(2)], [B(2)], { message: 'defender swap?' });
    expect(res.statusCode).toBe(201);
    const o = res.json().offer;
    expect(o).toMatchObject({
      status: 'pending',
      fromUserId: alice.id,
      fromTeam: 'Alice FC',
      toUserId: bob.id,
      toTeam: 'Bob FC',
      message: 'defender swap?',
    });
    expect(o.give.map((p: { id: number }) => p.id)).toEqual([A(2)]);
    expect(o.receive.map((p: { id: number }) => p.id)).toEqual([B(2)]);
  });

  it('does not move any player until accepted', async () => {
    await offer(alice, bob, [A(2)], [B(2)]);
    expect(ownerOf(A(2))).toBe(alice.id);
    expect(ownerOf(B(2))).toBe(bob.id);
  });

  it('requires a session and league membership', async () => {
    const anon = await ctx.app.inject({ method: 'POST', url: `/api/leagues/${leagueId}/trades`, payload: {} });
    expect(anon.statusCode).toBe(401);
    const outsider = await registerUser(ctx, 'dave');
    expect((await offer(outsider, bob, [A(2)], [B(2)])).statusCode).toBe(404);
  });

  it('404s a recipient who is not in the league', async () => {
    const outsider = await registerUser(ctx, 'dave');
    const res = await offer(alice, outsider, [A(2)], [B(2)]);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('member_not_found');
  });

  it('refuses an offer to yourself', async () => {
    const res = await offer(alice, alice, [A(2)], [A(3)]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_with_self');
  });

  it('refuses giving a player you do not own', async () => {
    const res = await offer(alice, bob, [B(3)], [B(2)]);
    expect(res.json().error.code).toBe('not_your_player');
  });

  it('refuses asking for a player the recipient does not own', async () => {
    const res = await offer(alice, bob, [A(2)], [A(3)]);
    expect(res.json().error.code).toBe('not_their_player');
  });

  it('refuses a swap that would break either squad quota', async () => {
    const res = await offer(alice, bob, [A(2)], [B(7)]); // DEF for MID: 4 DEF / 6 MID
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_unbalanced');
  });

  it('accepts a multi-player offer whose positions balance', async () => {
    const res = await offer(alice, bob, [A(2), A(7)], [B(7), B(3)]);
    expect(res.statusCode).toBe(201);
  });

  it('rejects more than three players per side with 400', async () => {
    const res = await offer(alice, bob, [A(2), A(3), A(4), A(5)], [B(2), B(3), B(4), B(5)]);
    expect(res.statusCode).toBe(400);
  });

  it('is refused when the matchday is locked or missing', async () => {
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1), status: 'live' }).where(eq(matchdays.id, matchdayId)).run();
    expect((await offer(alice, bob, [A(2)], [B(2)])).json().error.code).toBe('matchday_locked');
    ctx.database.db.delete(matchdays).where(eq(matchdays.id, matchdayId)).run();
    expect((await offer(alice, bob, [A(2)], [B(2)])).json().error.code).toBe('no_matchday');
  });
});

describe('budget and club limit on trades', () => {
  it('refuses an offer that would put a manager over budget', async () => {
    updatePlayers(ctx, [B(2)], { price: 500 }); // Alice: 750 - 50 + 500 = 1200
    const res = await offer(alice, bob, [A(2)], [B(2)]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_unbalanced');
  });

  it('refuses an offer that would bring a fifth player from one club', async () => {
    updatePlayers(ctx, [A(0), A(7), A(8), A(9), B(2)], { club: 'Arsenal' });
    const res = await offer(alice, bob, [A(2)], [B(2)]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_unbalanced');
  });

  it('accepts an offer whose prices still fit both budgets', async () => {
    updatePlayers(ctx, [B(2)], { price: 250 }); // Alice: 750 - 50 + 250 = 950
    const id = (await offer(alice, bob, [A(2)], [B(2)])).json().offer.id;
    expect((await call('POST', bob, `/trades/${id}/accept`)).statusCode).toBe(200);
  });

  it('closes a pending offer as stale when a later price change breaks a budget', async () => {
    const id = await sendDefSwap();
    updatePlayers(ctx, [B(2)], { price: 500 });
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_stale');
    expect(ownerOf(A(2))).toBe(alice.id);
  });
});

describe('GET /api/leagues/:id/trades', () => {
  it('shows the offer to sender and recipient but not to a third manager', async () => {
    await sendDefSwap();
    expect((await call('GET', alice, '/trades')).json().offers).toHaveLength(1);
    expect((await call('GET', bob, '/trades')).json().offers).toHaveLength(1);
    expect((await call('GET', carol, '/trades')).json().offers).toHaveLength(0);
  });

  it('filters by status', async () => {
    const id = await sendDefSwap();
    await call('POST', alice, `/trades/${id}/cancel`);
    expect((await call('GET', alice, '/trades?status=pending')).json().offers).toHaveLength(0);
    expect((await call('GET', alice, '/trades?status=cancelled')).json().offers).toHaveLength(1);
  });

  it('rejects an unknown status filter with 400', async () => {
    expect((await call('GET', alice, '/trades?status=bogus')).statusCode).toBe(400);
  });

  it('shows a pending offer as expired once its matchday locks', async () => {
    const id = await sendDefSwap();
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1), status: 'live' }).where(eq(matchdays.id, matchdayId)).run();
    const body = (await call('GET', bob, '/trades')).json();
    expect(body.offers[0]).toMatchObject({ id, status: 'expired' });
    expect(statusOf(id)).toBe('expired');
  });

  it('404s non-members', async () => {
    const outsider = await registerUser(ctx, 'dave');
    expect((await call('GET', outsider, '/trades')).statusCode).toBe(404);
  });
});

describe('POST /api/leagues/:id/trades/:offerId/accept', () => {
  it('swaps the players between the two squads', async () => {
    const id = await sendDefSwap();
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(200);
    expect(res.json().offer.status).toBe('accepted');
    expect(ownerOf(A(2))).toBe(bob.id);
    expect(ownerOf(B(2))).toBe(alice.id);
    expect(statusOf(id)).toBe('accepted');
  });

  it('keeps both squads at 15 and moves a multi-player trade whole', async () => {
    const id = (await offer(alice, bob, [A(2), A(7)], [B(7), B(3)])).json().offer.id;
    await call('POST', bob, `/trades/${id}/accept`);
    const count = (userId: number) =>
      (ctx.database.sqlite.prepare('SELECT COUNT(*) AS n FROM squad_players WHERE league_id = ? AND user_id = ?').get(leagueId, userId) as { n: number }).n;
    expect(count(alice.id)).toBe(15);
    expect(count(bob.id)).toBe(15);
    expect([ownerOf(A(2)), ownerOf(A(7)), ownerOf(B(7)), ownerOf(B(3))]).toEqual([bob.id, bob.id, alice.id, alice.id]);
  });

  it('puts the incoming players into the lineup slots of the outgoing ones, for both managers', async () => {
    await call('PUT', alice, '/lineup', lineup442Payload(a));
    await call('PUT', bob, '/lineup', lineup442Payload(b));
    const id = await sendDefSwap();
    await call('POST', bob, `/trades/${id}/accept`);
    const aliceLineup = (await call('GET', alice, '/lineup')).json().lineup;
    const bobLineup = (await call('GET', bob, '/lineup')).json().lineup;
    expect(aliceLineup.starters[1].id).toBe(B(2));
    expect(bobLineup.starters[1].id).toBe(A(2));
  });

  it('only the recipient may accept', async () => {
    const id = await sendDefSwap();
    const bySender = await call('POST', alice, `/trades/${id}/accept`);
    expect(bySender.statusCode).toBe(403);
    expect(bySender.json().error.code).toBe('forbidden');
    expect((await call('POST', carol, `/trades/${id}/accept`)).statusCode).toBe(404);
    expect(statusOf(id)).toBe('pending');
  });

  it('404s an unknown offer', async () => {
    expect((await call('POST', bob, '/trades/9999/accept')).json().error.code).toBe('trade_not_found');
  });

  it('cannot be accepted twice, even simultaneously', async () => {
    const id = await sendDefSwap();
    const results = await Promise.all([call('POST', bob, `/trades/${id}/accept`), call('POST', bob, `/trades/${id}/accept`)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.statusCode === 409)?.json().error.code).toBe('trade_not_pending');
    expect(ownerOf(A(2))).toBe(bob.id);
  });

  it('marks other pending offers that name a moved player as stale', async () => {
    const first = await sendDefSwap();
    const second = (await offer(alice, bob, [A(2)], [B(3)])).json().offer.id;
    const third = (await offer(alice, bob, [A(4)], [B(4)])).json().offer.id;
    await call('POST', bob, `/trades/${first}/accept`);
    expect(statusOf(second)).toBe('stale');
    expect(statusOf(third)).toBe('pending');
  });

  it('goes stale when a free-agent transfer already moved a player in the offer', async () => {
    const id = await sendDefSwap();
    const freeDef = pool.DEF[10] as number;
    await call('POST', bob, '/transfers', { outPlayerId: B(2), inPlayerId: freeDef });
    expect(statusOf(id)).toBe('stale');
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_not_pending');
  });

  it('detects a changed owner at accept time, marks the offer stale and moves nothing', async () => {
    const id = await sendDefSwap();
    ctx.database.sqlite.prepare('DELETE FROM squad_players WHERE league_id = ? AND player_id = ?').run(leagueId, B(2));
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_stale');
    expect(statusOf(id)).toBe('stale');
    expect(ownerOf(A(2))).toBe(alice.id);
  });

  it('is refused after the matchday locks, moving nothing', async () => {
    const id = await sendDefSwap();
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1), status: 'live' }).where(eq(matchdays.id, matchdayId)).run();
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('matchday_locked');
    expect(ownerOf(A(2))).toBe(alice.id);
  });

  it('expires an offer made for an earlier matchday', async () => {
    const id = await sendDefSwap();
    ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, matchdayId)).run();
    seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_expired');
    expect(statusOf(id)).toBe('expired');
  });
});

describe('reject and cancel', () => {
  it('the recipient can reject and the sender can cancel', async () => {
    const first = await sendDefSwap();
    const rejected = await call('POST', bob, `/trades/${first}/reject`);
    expect(rejected.json().offer.status).toBe('rejected');

    const second = (await offer(alice, bob, [A(3)], [B(3)])).json().offer.id;
    const cancelled = await call('POST', alice, `/trades/${second}/cancel`);
    expect(cancelled.json().offer.status).toBe('cancelled');
  });

  it('the wrong party is forbidden', async () => {
    const id = await sendDefSwap();
    expect((await call('POST', alice, `/trades/${id}/reject`)).statusCode).toBe(403);
    expect((await call('POST', bob, `/trades/${id}/cancel`)).statusCode).toBe(403);
    expect(statusOf(id)).toBe('pending');
  });

  it('a resolved offer cannot be changed again', async () => {
    const id = await sendDefSwap();
    await call('POST', alice, `/trades/${id}/cancel`);
    const res = await call('POST', bob, `/trades/${id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('trade_not_pending');
    expect((await call('POST', bob, `/trades/${id}/reject`)).json().error.code).toBe('trade_not_pending');
  });
});

describe('expireLockedOffers', () => {
  it('expires pending offers whose matchday has locked and leaves the rest', async () => {
    const id = await sendDefSwap();
    expect(expireLockedOffers(ctx.database.db, new Date())).toBe(0);
    expect(statusOf(id)).toBe('pending');
    expect(expireLockedOffers(ctx.database.db, new Date(Date.now() + 6 * 60 * 60 * 1000))).toBe(1);
    expect(statusOf(id)).toBe('expired');
  });
});
