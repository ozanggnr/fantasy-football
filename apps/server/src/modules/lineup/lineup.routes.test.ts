import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { matchdays } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  joinLeagueAs,
  registerUser,
  seedMatchday,
  seedPlayers,
  squadFromPool,
  type PlayerIds,
  type TestUser,
} from '../../test/seed';
import { resolveLineup } from './service';

let ctx: TestContext;
let pool: PlayerIds;
let alice: TestUser;
let bob: TestUser;
let leagueId: number;
/** Alice's squad by position order: GK s[0-1], DEF s[2-6], MID s[7-11], FWD s[12-14]. */
let s: number[];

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
});

afterEach(async () => {
  await ctx.close();
});

const at = (index: number): number => s[index] as number;

const lineup442 = (over: Record<string, unknown> = {}) => ({
  formation: '4-4-2',
  starters: [at(0), at(2), at(3), at(4), at(5), at(7), at(8), at(9), at(10), at(12), at(13)],
  bench: [at(1), at(6), at(11), at(14)],
  captainId: at(12),
  viceId: at(7),
  confirm: true,
  ...over,
});

const lineup4231 = () => ({
  formation: '4-2-3-1',
  starters: [at(0), at(2), at(3), at(4), at(5), at(7), at(8), at(9), at(10), at(11), at(12)],
  bench: [at(1), at(6), at(13), at(14)],
  captainId: at(12),
  viceId: at(7),
  confirm: true,
});

const save = (user: TestUser, payload: object, league = leagueId) =>
  ctx.app.inject({ method: 'PUT', url: `/api/leagues/${league}/lineup`, headers: { cookie: user.cookie }, payload });

const view = (user: TestUser, league = leagueId) =>
  ctx.app.inject({ method: 'GET', url: `/api/leagues/${league}/lineup`, headers: { cookie: user.cookie } });

const count = (table: string): number =>
  (ctx.database.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('access', () => {
  it('requires a session', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: `/api/leagues/${leagueId}/lineup` });
    expect(res.statusCode).toBe(401);
  });

  it('answers 404 to non-members on both GET and PUT', async () => {
    const outsider = await registerUser(ctx, 'carol');
    expect((await view(outsider)).statusCode).toBe(404);
    seedMatchday(ctx, { lockAt: inHours(5) });
    expect((await save(outsider, lineup442())).statusCode).toBe(404);
  });
});

describe('GET /api/leagues/:id/lineup', () => {
  it('reports no matchday and no lineup before fixtures are synced', async () => {
    const body = (await view(alice)).json();
    expect(body).toMatchObject({ matchday: null, lineup: null, source: 'none' });
  });

  it('shows the open matchday with its lock time and no lineup yet', async () => {
    const md = seedMatchday(ctx, { lockAt: inHours(5) });
    const body = (await view(alice)).json();
    expect(body.matchday).toMatchObject({ id: md, round: 'Round 1', locked: false });
    expect(body).toMatchObject({ lineup: null, source: 'none' });
  });

  it('flags the matchday as locked once lockAt has passed', async () => {
    seedMatchday(ctx, { lockAt: inHours(-1), status: 'live' });
    expect((await view(alice)).json().matchday.locked).toBe(true);
  });
});

describe('PUT /api/leagues/:id/lineup', () => {
  beforeEach(() => {
    seedMatchday(ctx, { lockAt: inHours(5) });
  });

  it('saves and confirms a valid lineup, returning players in slot order', async () => {
    const res = await save(alice, lineup442());
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.source).toBe('saved');
    expect(body.lineup.formation).toBe('4-4-2');
    expect(body.lineup.starters.map((p: { id: number }) => p.id)).toEqual(lineup442().starters);
    expect(body.lineup.bench.map((p: { id: number }) => p.id)).toEqual(lineup442().bench);
    expect(body.lineup).toMatchObject({ captainId: at(12), viceId: at(7) });
    expect(body.lineup.confirmedAt).not.toBeNull();
  });

  it('GET returns what was saved', async () => {
    await save(alice, lineup442());
    const body = (await view(alice)).json();
    expect(body.source).toBe('saved');
    expect(body.lineup.starters).toHaveLength(11);
  });

  it('saves a draft (confirm=false) without confirming', async () => {
    const body = (await save(alice, lineup442({ confirm: false }))).json();
    expect(body.lineup.confirmedAt).toBeNull();
  });

  it('replaces the previous lineup instead of adding rows', async () => {
    await save(alice, lineup442());
    await save(alice, lineup4231());
    expect(count('lineups')).toBe(1);
    expect(count('lineup_players')).toBe(15);
    expect((await view(alice)).json().lineup.formation).toBe('4-2-3-1');
  });

  it('remembers the formation as the manager preference on My Club', async () => {
    await save(alice, lineup4231());
    const row = ctx.database.sqlite
      .prepare('SELECT formation FROM league_members WHERE league_id = ? AND user_id = ?')
      .get(leagueId, alice.id) as { formation: string };
    expect(row.formation).toBe('4-2-3-1');
  });

  it('keeps each manager lineup separate', async () => {
    await save(alice, lineup442());
    expect((await view(bob)).json().lineup).toBeNull();
  });

  it.each([
    ['unknown formation', { formation: '9-9-9' }, 400, 'invalid_input'],
    ['too few starters', { starters: [1, 2, 3] }, 400, 'invalid_input'],
    ['extra field', { hacker: true }, 400, 'invalid_input'],
  ])('rejects %s with %i', async (_label, patch, status, code) => {
    const res = await save(alice, lineup442(patch));
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe(code);
  });

  it('refuses a player from another manager squad', async () => {
    const bobsPlayer = pool.FWD[3] as number;
    const bench = [at(1), at(6), at(11), bobsPlayer];
    const res = await save(alice, lineup442({ bench }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('player_not_in_squad');
  });

  it('refuses a duplicate player', async () => {
    const res = await save(alice, lineup442({ bench: [at(1), at(6), at(11), at(12)] }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('duplicate_player');
  });

  it('refuses starters that do not fit the formation', async () => {
    const res = await save(alice, lineup442({ formation: '4-3-3' }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('formation_mismatch');
  });

  it('refuses a captain on the bench and a vice equal to the captain', async () => {
    const benchCaptain = await save(alice, lineup442({ captainId: at(11) }));
    expect(benchCaptain.json().error.code).toBe('captain_invalid');
    const sameVice = await save(alice, lineup442({ viceId: at(12) }));
    expect(sameVice.json().error.code).toBe('vice_invalid');
  });

  it('refuses a lineup until the squad is complete', async () => {
    const carol = await registerUser(ctx, 'carol');
    const other = await createLeagueAs(ctx, carol, 'Carol FC');
    giveSquad(ctx, other.id, carol.id, s.slice(0, 14));
    const res = await save(carol, lineup442(), other.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('squad_incomplete');
  });

  it('refuses a rejected save without touching the stored lineup', async () => {
    await save(alice, lineup442());
    await save(alice, lineup442({ formation: '4-3-3' }));
    expect((await view(alice)).json().lineup.formation).toBe('4-4-2');
    expect(count('lineup_players')).toBe(15);
  });
});

describe('lock and schedule', () => {
  it('refuses changes once the matchday is locked, and keeps the old lineup', async () => {
    const md = seedMatchday(ctx, { lockAt: inHours(5) });
    await save(alice, lineup442());
    ctx.database.db.update(matchdays).set({ lockAt: inHours(-1), status: 'live' }).where(eq(matchdays.id, md)).run();
    const res = await save(alice, lineup4231());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('matchday_locked');
    expect((await view(alice)).json().lineup.formation).toBe('4-4-2');
  });

  it('answers 409 no_matchday when nothing is scheduled', async () => {
    const res = await save(alice, lineup442());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('no_matchday');
  });
});

describe('carry-over when a manager does not confirm in time', () => {
  async function confirmedForFirstThenAdvance(): Promise<{ first: number; second: number }> {
    const first = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
    await save(alice, lineup442());
    ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, first)).run();
    const second = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });
    return { first, second };
  }

  it('GET shows the last confirmed lineup as carried, with where it came from', async () => {
    const { first, second } = await confirmedForFirstThenAdvance();
    const body = (await view(alice)).json();
    expect(body.matchday.id).toBe(second);
    expect(body.source).toBe('carried');
    expect(body.carriedFrom).toMatchObject({ id: first });
    expect(body.lineup.starters).toHaveLength(11);
  });

  it('resolveLineup uses the carried lineup until the manager confirms a new one', async () => {
    const { first, second } = await confirmedForFirstThenAdvance();
    const db = ctx.database.db;
    expect(resolveLineup(db, leagueId, alice.id, second)?.sourceMatchdayId).toBe(first);

    await save(alice, { ...lineup4231(), confirm: false });
    expect(resolveLineup(db, leagueId, alice.id, second)?.sourceMatchdayId).toBe(first);

    await save(alice, lineup4231());
    const resolved = resolveLineup(db, leagueId, alice.id, second);
    expect(resolved?.sourceMatchdayId).toBe(second);
    expect(resolved?.lineup.formation).toBe('4-2-3-1');
    expect(resolveLineup(db, leagueId, alice.id, first)?.lineup.formation).toBe('4-4-2');
  });

  it('ignores a carried lineup that names a player the manager no longer owns', async () => {
    const { second } = await confirmedForFirstThenAdvance();
    ctx.database.sqlite.prepare('DELETE FROM squad_players WHERE league_id = ? AND player_id = ?').run(leagueId, at(2));
    expect((await view(alice)).json().source).toBe('none');
    expect(resolveLineup(ctx.database.db, leagueId, alice.id, second)).toBeNull();
  });

  it('resolveLineup returns null for a manager who never confirmed anything', async () => {
    const { second } = await confirmedForFirstThenAdvance();
    expect(resolveLineup(ctx.database.db, leagueId, bob.id, second)).toBeNull();
  });
});
