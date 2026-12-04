import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, sessionCookie, type TestContext } from '../../test/helpers';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await ctx.close();
});

/** Register a user and return their session cookie header value. */
async function userCookie(username: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'correct-horse' },
  });
  return sessionCookie(res.headers['set-cookie']);
}

const createLeague = (cookie: string, overrides: Record<string, unknown> = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/leagues',
    headers: { cookie },
    payload: {
      name: 'Friends UCL',
      teamName: 'Ozan FC',
      color: '#ff3b6b',
      maxManagers: 5,
      ...overrides,
    },
  });

const joinLeague = (cookie: string, inviteCode: string, teamName: string, color = '#00ff88') =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/leagues/join',
    headers: { cookie },
    payload: { inviteCode, teamName, color },
  });

describe('POST /api/leagues', () => {
  it('creates a league, makes the creator admin and first member, and returns an invite code', async () => {
    const cookie = await userCookie('ozan');
    const res = await createLeague(cookie);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.league).toMatchObject({ name: 'Friends UCL', maxManagers: 5, memberCount: 1, isAdmin: true });
    expect(body.league.inviteCode).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  });

  it('requires a session', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/leagues',
      payload: { name: 'X', teamName: 'X', color: '#ffffff', maxManagers: 5 },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects maxManagers outside 2–5 with 400', async () => {
    const cookie = await userCookie('ozan');
    const res = await createLeague(cookie, { maxManagers: 6 });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /api/leagues/join', () => {
  it('lets a user join with a valid invite code and team name', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();

    const aliCookie = await userCookie('ali');
    const res = await joinLeague(aliCookie, league.inviteCode, 'Ali United');
    expect(res.statusCode).toBe(200);
    expect(res.json().league).toMatchObject({ id: league.id, memberCount: 2, isAdmin: false });
  });

  it('accepts the invite code in lowercase', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();
    const aliCookie = await userCookie('ali');
    const res = await joinLeague(aliCookie, league.inviteCode.toLowerCase(), 'Ali United');
    expect(res.statusCode).toBe(200);
  });

  it('returns 404 for an unknown invite code', async () => {
    const cookie = await userCookie('ali');
    const res = await joinLeague(cookie, 'ZZ2222', 'Ali United');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('league_not_found');
  });

  it('returns 409 when the user is already a member', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();
    const res = await joinLeague(ownerCookie, league.inviteCode, 'Second Team');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('already_member');
  });

  it('returns 409 when the team name is already taken in that league', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie, { teamName: 'Dream Team' })).json();
    const aliCookie = await userCookie('ali');
    const res = await joinLeague(aliCookie, league.inviteCode, 'dream team');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('team_name_taken');
  });

  it('returns 409 league_full once the league holds maxManagers', async () => {
    const ownerCookie = await userCookie('owner');
    const { league } = (await createLeague(ownerCookie, { maxManagers: 2 })).json();
    const aliCookie = await userCookie('ali');
    expect((await joinLeague(aliCookie, league.inviteCode, 'Ali')).statusCode).toBe(200);

    const kemalCookie = await userCookie('kemal');
    const res = await joinLeague(kemalCookie, league.inviteCode, 'Kemal');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('league_full');
  });

  it('caps a league at 5 managers in total', async () => {
    const ownerCookie = await userCookie('owner');
    const { league } = (await createLeague(ownerCookie, { maxManagers: 5 })).json();
    for (const name of ['pal2', 'pal3', 'pal4', 'pal5']) {
      const cookie = await userCookie(name);
      expect((await joinLeague(cookie, league.inviteCode, `${name} team`)).statusCode).toBe(200);
    }
    const sixth = await userCookie('pal6');
    const res = await joinLeague(sixth, league.inviteCode, 'pal6 team');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('league_full');
  });

  it('validates the body with 400', async () => {
    const cookie = await userCookie('ali');
    const res = await joinLeague(cookie, 'bad', 'Ali', 'not-a-color');
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/leagues', () => {
  it('lists only leagues the user belongs to', async () => {
    const ownerCookie = await userCookie('ozan');
    await createLeague(ownerCookie, { name: 'Mine' });
    const otherCookie = await userCookie('ali');
    await createLeague(otherCookie, { name: 'Not mine' });

    const res = await ctx.app.inject({ method: 'GET', url: '/api/leagues', headers: { cookie: ownerCookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().leagues.map((l: { name: string }) => l.name)).toEqual(['Mine']);
  });
});

describe('GET /api/leagues/:id', () => {
  it('returns members to a member', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/leagues/${league.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().league.members).toEqual([
      expect.objectContaining({ username: 'ozan', teamName: 'Ozan FC', isAdmin: true }),
    ]);
  });

  it('returns 404 to a non-member so league existence is not leaked', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();
    const outsider = await userCookie('outsider');
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/leagues/${league.id}`,
      headers: { cookie: outsider },
    });
    expect(res.statusCode).toBe(404);
  });

  it('does not expose the invite code to non-admin members', async () => {
    const ownerCookie = await userCookie('ozan');
    const { league } = (await createLeague(ownerCookie)).json();
    const aliCookie = await userCookie('ali');
    await joinLeague(aliCookie, league.inviteCode, 'Ali');
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/leagues/${league.id}`,
      headers: { cookie: aliCookie },
    });
    expect(res.json().league.inviteCode).toBeUndefined();
  });
});
