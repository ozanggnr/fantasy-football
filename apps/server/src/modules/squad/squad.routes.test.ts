import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { players } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
import {
  createLeagueAs,
  inHours,
  joinLeagueAs,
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

beforeEach(async () => {
  ctx = await createTestContext();
  pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  leagueId = league.id;
});

afterEach(async () => {
  await ctx.close();
});

const pick = (user: TestUser, playerId: number, league = leagueId) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/leagues/${league}/squad`,
    headers: { cookie: user.cookie },
    payload: { playerId },
  });

const get = (user: TestUser, url: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: user.cookie } });

async function pickAll(user: TestUser, ids: number[]): Promise<void> {
  for (const id of ids) expect((await pick(user, id)).statusCode).toBe(201);
}

describe('POST /api/leagues/:id/squad', () => {
  it('adds the player to the caller squad and returns the squad', async () => {
    const res = await pick(alice, pool.GK[0] as number);
    expect(res.statusCode).toBe(201);
    expect(res.json().squad).toEqual([expect.objectContaining({ id: pool.GK[0], position: 'GK', name: 'GK 1' })]);
  });

  it('requires a session', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: `/api/leagues/${leagueId}/squad`, payload: { playerId: 1 } });
    expect(res.statusCode).toBe(401);
  });

  it('answers 404 to non-members without revealing the league', async () => {
    const outsider = await registerUser(ctx, 'carol');
    const res = await pick(outsider, pool.GK[0] as number);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('league_not_found');
  });

  it('rejects a bad body with 400', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/leagues/${leagueId}/squad`,
      headers: { cookie: alice.cookie },
      payload: { playerId: 'x' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('404s an unknown player', async () => {
    const res = await pick(alice, 99999);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('player_not_found');
  });

  it('refuses a player who left the competition', async () => {
    const id = pool.FWD[0] as number;
    ctx.database.db.update(players).set({ active: false }).where(eq(players.id, id)).run();
    const res = await pick(alice, id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('player_unavailable');
  });

  it('first come, first served: a second manager gets 409 player_taken', async () => {
    const id = pool.MID[0] as number;
    expect((await pick(alice, id)).statusCode).toBe(201);
    const res = await pick(bob, id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('player_taken');
  });

  it('tells a manager when they already own the player', async () => {
    const id = pool.MID[0] as number;
    await pick(alice, id);
    const res = await pick(alice, id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('already_owned');
  });

  it('lets the same player belong to different managers in different leagues', async () => {
    const dave = await registerUser(ctx, 'dave');
    const other = await createLeagueAs(ctx, dave, 'Dave FC');
    const id = pool.DEF[0] as number;
    expect((await pick(alice, id)).statusCode).toBe(201);
    expect((await pick(dave, id, other.id)).statusCode).toBe(201);
  });

  it('with two simultaneous picks of one player, exactly one wins', async () => {
    const id = pool.FWD[0] as number;
    const results = await Promise.all([pick(alice, id), pick(bob, id)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });

  it('enforces position quotas: a third goalkeeper is refused', async () => {
    await pickAll(alice, pool.GK.slice(0, 2));
    const res = await pick(alice, pool.GK[2] as number);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('position_full');
  });

  it('accepts a full 15-man squad and refuses a 16th', async () => {
    await pickAll(alice, squadFromPool(pool));
    const squad = (await get(alice, `/api/leagues/${leagueId}/squads`)).json().squads;
    expect(squad.find((s: { teamName: string }) => s.teamName === 'Alice FC').players).toHaveLength(15);
    const res = await pick(alice, pool.FWD[7] as number);
    expect(res.statusCode).toBe(409);
    expect(['position_full', 'squad_full']).toContain(res.json().error.code);
  });

  it('is refused while the current matchday is locked', async () => {
    seedMatchday(ctx, { lockAt: inHours(-1), status: 'live' });
    const res = await pick(alice, pool.GK[0] as number);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('matchday_locked');
  });

  it('is allowed while the current matchday is still open', async () => {
    seedMatchday(ctx, { lockAt: inHours(5) });
    expect((await pick(alice, pool.GK[0] as number)).statusCode).toBe(201);
  });
});

describe('budget and club limit', () => {
  it('rejects a pick that would pass the budget', async () => {
    const [a, b, c] = [pool.GK[0], pool.DEF[0], pool.MID[0]] as number[];
    updatePlayers(ctx, [a as number, b as number], { price: 400 });
    updatePlayers(ctx, [c as number], { price: 300 });
    await pickAll(alice, [a as number, b as number]);
    const res = await pick(alice, c as number);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('budget_exceeded');
  });

  it('allows a pick that uses exactly the money left', async () => {
    const [a, b, c] = [pool.GK[0], pool.DEF[0], pool.MID[0]] as number[];
    updatePlayers(ctx, [a as number, b as number], { price: 400 });
    updatePlayers(ctx, [c as number], { price: 200 });
    await pickAll(alice, [a as number, b as number]);
    expect((await pick(alice, c as number)).statusCode).toBe(201);
  });

  it('gives every manager their own budget', async () => {
    const [a, b, c] = [pool.GK[0], pool.DEF[0], pool.MID[0]] as number[];
    updatePlayers(ctx, [a as number, b as number, c as number], { price: 400 });
    await pickAll(alice, [a as number, b as number]);
    expect((await pick(bob, c as number)).statusCode).toBe(201);
  });

  it('rejects a fifth player from one club', async () => {
    const five = [pool.GK[0], pool.DEF[0], pool.DEF[1], pool.MID[0], pool.MID[1]] as number[];
    updatePlayers(ctx, five, { club: 'Arsenal' });
    await pickAll(alice, five.slice(0, 4));
    const res = await pick(alice, five[4] as number);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('club_limit');
  });

  it('counts the club limit per manager', async () => {
    const five = [pool.GK[0], pool.DEF[0], pool.DEF[1], pool.MID[0], pool.MID[1]] as number[];
    updatePlayers(ctx, five, { club: 'Arsenal' });
    await pickAll(alice, five.slice(0, 4));
    expect((await pick(bob, five[4] as number)).statusCode).toBe(201);
  });

  it('shows what each manager has spent and has left', async () => {
    updatePlayers(ctx, [pool.GK[0] as number], { price: 120 });
    await pickAll(alice, [pool.GK[0] as number]);
    const squads = (await get(alice, `/api/leagues/${leagueId}/squads`)).json().squads;
    expect(squads[0]).toMatchObject({ budget: 1000, spent: 120, remaining: 880 });
    expect(squads[1]).toMatchObject({ spent: 0, remaining: 1000 });
  });

  it('lists price, shirt number and photo on market players', async () => {
    ctx.database.sqlite
      .prepare("UPDATE players SET shirt_number = 7, photo_url = 'https://example.test/p.png', price = 85 WHERE id = ?")
      .run(pool.FWD[0]);
    const res = await get(alice, `/api/leagues/${leagueId}/players?position=FWD&limit=1`);
    expect(res.json().players[0]).toMatchObject({ price: 85, number: 7, photoUrl: 'https://example.test/p.png' });
  });
});

describe('GET /api/leagues/:id/squads', () => {
  it('shows every manager squad with position counts', async () => {
    await pickAll(alice, [pool.GK[0] as number, pool.DEF[0] as number]);
    await pickAll(bob, [pool.MID[0] as number]);
    const res = await get(bob, `/api/leagues/${leagueId}/squads`);
    expect(res.statusCode).toBe(200);
    const squads = res.json().squads as Array<{ teamName: string; counts: Record<string, number>; players: unknown[] }>;
    expect(squads.map((s) => s.teamName).sort()).toEqual(['Alice FC', 'Bob FC']);
    expect(squads.find((s) => s.teamName === 'Alice FC')?.counts).toEqual({ GK: 1, DEF: 1, MID: 0, FWD: 0 });
    expect(squads.find((s) => s.teamName === 'Bob FC')?.players).toHaveLength(1);
  });

  it('404s non-members', async () => {
    const outsider = await registerUser(ctx, 'carol');
    expect((await get(outsider, `/api/leagues/${leagueId}/squads`)).statusCode).toBe(404);
  });
});

describe('GET /api/leagues/:id/players', () => {
  const list = (user: TestUser, query = '') => get(user, `/api/leagues/${leagueId}/players${query}`);

  it('lists players with their owner in this league, or null for free agents', async () => {
    const owned = pool.GK[0] as number;
    await pick(alice, owned);
    const body = (await list(bob, '?position=GK')).json();
    const byId = new Map<number, { owner: { teamName: string } | null }>(body.players.map((p: { id: number }) => [p.id, p]));
    expect(byId.get(owned)?.owner).toMatchObject({ teamName: 'Alice FC' });
    expect(byId.get(pool.GK[1] as number)?.owner).toBeNull();
    expect(body.total).toBe(pool.GK.length);
  });

  it('filters by position, free-agent availability and name search', async () => {
    await pick(alice, pool.FWD[0] as number);
    const free = (await list(bob, '?position=FWD&availability=free')).json();
    expect(free.players.every((p: { position: string; owner: unknown }) => p.position === 'FWD' && p.owner === null)).toBe(true);
    expect(free.total).toBe(pool.FWD.length - 1);

    const search = (await list(bob, '?q=fwd 3')).json();
    expect(search.players.map((p: { name: string }) => p.name)).toEqual(['FWD 3']);
  });

  it('paginates with limit and offset', async () => {
    const first = (await list(alice, '?limit=5&offset=0')).json();
    const second = (await list(alice, '?limit=5&offset=5')).json();
    expect(first.players).toHaveLength(5);
    expect(second.players).toHaveLength(5);
    expect(first.players[0].id).not.toBe(second.players[0].id);
  });

  it('rejects an invalid position filter with 400', async () => {
    expect((await list(alice, '?position=XYZ')).statusCode).toBe(400);
  });

  it('404s non-members', async () => {
    const outsider = await registerUser(ctx, 'carol');
    expect((await list(outsider)).statusCode).toBe(404);
  });
});
