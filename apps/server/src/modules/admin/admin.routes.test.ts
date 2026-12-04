import { afterEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { matchdays } from '../../db/schema';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  lineup442Payload,
  registerUser,
  seedFixture,
  seedMatchday,
  seedPlayers,
  seedStats,
  squadFromPool,
} from '../../test/seed';
import { scoreMatchday } from '../scoring/service';
import { apiFixture, apiSquad, ARSENAL, PSG } from '../../test/apifootball-data';
import { createTestContext, sessionCookie, type TestContext } from '../../test/helpers';
import { ApiFootballError, type ApiFootballSource } from '../../integrations/apifootball/client';

let ctx: TestContext | undefined;

afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

function stubSource(overrides: Partial<ApiFootballSource> = {}): ApiFootballSource {
  return {
    getFixtures: vi.fn(async () => [
      apiFixture({ id: 500, date: '2026-09-15T19:00:00Z', status: 'FT', goals: { home: 2, away: 0 }, home: ARSENAL, away: PSG }),
    ]),
    getTeams: vi.fn(async () => [{ team: ARSENAL }]),
    getSquad: vi.fn(async () =>
      apiSquad(ARSENAL, [
        { id: 1, name: 'Raya', position: 'Goalkeeper' },
        { id: 2, name: 'Saka', position: 'Attacker' },
      ]),
    ),
    getFixturePlayers: vi.fn(async () => []),
    ...overrides,
  };
}

async function setup(options: Parameters<typeof createTestContext>[0] = {}) {
  ctx = await createTestContext({ adminUsernames: ['boss'], ...options });
  const login = async (username: string) => {
    const res = await ctx!.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username, password: 'correct-horse' },
    });
    return sessionCookie(res.headers['set-cookie']);
  };
  const admin = await login('boss');
  const plain = await login('regular');
  const post = (url: string, cookie: string, payload?: object) =>
    ctx!.app.inject({ method: 'POST', url, headers: { cookie }, ...(payload ? { payload } : {}) });
  const put = (url: string, cookie: string, payload: object) =>
    ctx!.app.inject({ method: 'PUT', url, headers: { cookie }, payload });
  return { admin, plain, post, put, sqlite: ctx.database.sqlite };
}

describe('admin access control', () => {
  it('rejects requests without a session with 401', async () => {
    await setup({ apiFootball: stubSource() });
    const res = await ctx!.app.inject({ method: 'POST', url: '/api/admin/sync/fixtures' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects non-admin users with 403', async () => {
    const t = await setup({ apiFootball: stubSource() });
    const res = await t.post('/api/admin/sync/fixtures', t.plain);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('forbidden');
  });

  it('matches admin usernames case-insensitively', async () => {
    const t = await setup({ apiFootball: stubSource(), adminUsernames: ['BOSS'] });
    expect((await t.post('/api/admin/sync/fixtures', t.admin)).statusCode).toBe(200);
  });
});

describe('manual sync endpoints', () => {
  it('POST /api/admin/sync/fixtures syncs and returns counts', async () => {
    const source = stubSource();
    const t = await setup({ apiFootball: source });
    const res = await t.post('/api/admin/sync/fixtures', t.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ matchdays: 1, fixtures: 1 });
    expect(source.getFixtures).toHaveBeenCalledWith({ league: 2, season: 2026 });
  });

  it('POST /api/admin/sync/players syncs the rosters', async () => {
    const t = await setup({ apiFootball: stubSource() });
    const res = await t.post('/api/admin/sync/players', t.admin);
    expect(res.json()).toEqual({ teams: 1, players: 2, incomplete: false });
  });

  it('POST /api/admin/fixtures/:id/sync-stats pulls stats for one fixture', async () => {
    const t = await setup({ apiFootball: stubSource() });
    await t.post('/api/admin/sync/fixtures', t.admin);
    const id = (t.sqlite.prepare('SELECT id FROM fixtures').get() as { id: number }).id;
    const res = await t.post(`/api/admin/fixtures/${id}/sync-stats`, t.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ upserted: 0, skippedUnknown: 0 });
  });

  it('answers 503 api_not_configured when no API key is set', async () => {
    const t = await setup();
    const res = await t.post('/api/admin/sync/fixtures', t.admin);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('api_not_configured');
  });

  it.each([
    ['plan', 502, 'api_plan_restricted'],
    ['auth', 502, 'api_auth_failed'],
    ['budget', 429, 'api_budget_exhausted'],
    ['daily_limit', 429, 'api_budget_exhausted'],
    ['rate_limit', 429, 'api_rate_limited'],
    ['network', 502, 'api_unreachable'],
  ] as const)('maps API error kind %s to %i %s', async (kind, status, code) => {
    const source = stubSource({
      getFixtures: vi.fn(async () => {
        throw new ApiFootballError(kind, 'Free plans do not have access to this season');
      }),
    });
    const t = await setup({ apiFootball: source });
    const res = await t.post('/api/admin/sync/fixtures', t.admin);
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe(code);
  });

  it('passes the API plan message through so the admin sees why', async () => {
    const source = stubSource({
      getFixtures: vi.fn(async () => {
        throw new ApiFootballError('plan', 'Free plans do not have access to this season, try from 2022 to 2024.');
      }),
    });
    const t = await setup({ apiFootball: source });
    const res = await t.post('/api/admin/sync/fixtures', t.admin);
    expect(res.json().error.message).toContain('2022 to 2024');
  });
});

describe('PUT /api/admin/fixtures/:fixtureId/players/:playerId/stats', () => {
  async function seeded() {
    const t = await setup({ apiFootball: stubSource() });
    await t.post('/api/admin/sync/fixtures', t.admin);
    await t.post('/api/admin/sync/players', t.admin);
    const fixtureId = (t.sqlite.prepare('SELECT id FROM fixtures').get() as { id: number }).id;
    const playerId = (t.sqlite.prepare('SELECT id FROM players WHERE api_id = 2').get() as { id: number }).id;
    return { ...t, fixtureId, playerId, url: `/api/admin/fixtures/${fixtureId}/players/${playerId}/stats` };
  }

  it('creates a stats row when none exists, defaulting unspecified fields to zero', async () => {
    const t = await seeded();
    const res = await t.put(t.url, t.admin, { minutes: 90, goals: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.json().stats).toMatchObject({ minutes: 90, goals: 2, assists: 0, yellowCards: 0, overridePoints: null });
  });

  it('updates only the provided fields on an existing row', async () => {
    const t = await seeded();
    await t.put(t.url, t.admin, { minutes: 90, goals: 2, assists: 1 });
    const res = await t.put(t.url, t.admin, { goals: 3 });
    expect(res.json().stats).toMatchObject({ minutes: 90, goals: 3, assists: 1 });
  });

  it('sets a points override and records which admin set it', async () => {
    const t = await seeded();
    const res = await t.put(t.url, t.admin, { minutes: 90, overridePoints: 15 });
    expect(res.json().stats.overridePoints).toBe(15);
    const row = t.sqlite.prepare('SELECT override_by_user_id AS by FROM player_stats').get() as { by: number };
    const adminId = (t.sqlite.prepare("SELECT id FROM users WHERE username = 'boss'").get() as { id: number }).id;
    expect(row.by).toBe(adminId);
  });

  it('clears the override with null', async () => {
    const t = await seeded();
    await t.put(t.url, t.admin, { minutes: 90, overridePoints: 15 });
    const res = await t.put(t.url, t.admin, { overridePoints: null });
    expect(res.json().stats.overridePoints).toBeNull();
    const row = t.sqlite.prepare('SELECT override_by_user_id AS by FROM player_stats').get() as { by: number | null };
    expect(row.by).toBeNull();
  });

  it('rejects negative counts and unknown fields with 400', async () => {
    const t = await seeded();
    expect((await t.put(t.url, t.admin, { goals: -1 })).statusCode).toBe(400);
    expect((await t.put(t.url, t.admin, { hackerField: 1 })).statusCode).toBe(400);
  });

  it('returns 404 for an unknown fixture or player', async () => {
    const t = await seeded();
    expect((await t.put(`/api/admin/fixtures/9999/players/${t.playerId}/stats`, t.admin, { goals: 1 })).statusCode).toBe(404);
    expect((await t.put(`/api/admin/fixtures/${t.fixtureId}/players/9999/stats`, t.admin, { goals: 1 })).statusCode).toBe(404);
  });

  it('forbids non-admins', async () => {
    const t = await seeded();
    expect((await t.put(t.url, t.plain, { goals: 1 })).statusCode).toBe(403);
  });
});

describe('rescoring after an admin change', () => {
  /** Alice has a confirmed 4-4-2 and every player in her squad played 90 minutes. */
  async function scoredSeason(finished: boolean) {
    const t = await setup();
    const c = ctx!;
    const pool = seedPlayers(c);
    const alice = await registerUser(c, 'alice');
    const league = await createLeagueAs(c, alice, 'Alice FC');
    const squad = squadFromPool(pool, 0);
    giveSquad(c, league.id, alice.id, squad);
    const matchday = seedMatchday(c, { lockAt: inHours(5) });
    await c.app.inject({
      method: 'PUT',
      url: `/api/leagues/${league.id}/lineup`,
      headers: { cookie: alice.cookie },
      payload: lineup442Payload(squad),
    });
    const fixture = seedFixture(c, matchday);
    for (const playerId of squad) seedStats(c, fixture, playerId);
    if (finished) {
      c.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, matchday)).run();
      scoreMatchday(c.database.db, matchday, new Date());
    }
    const captain = squad[12] as number;
    const points = (): number | undefined =>
      (c.database.sqlite.prepare('SELECT points FROM matchday_scores WHERE user_id = ?').get(alice.id) as { points: number } | undefined)?.points;
    return { t, fixture, captain, points };
  }

  it('updates the stored score straight away when an override is set on a finished matchday', async () => {
    const { t, fixture, captain, points } = await scoredSeason(true);
    expect(points()).toBe(24);

    const res = await t.put(`/api/admin/fixtures/${fixture}/players/${captain}/stats`, t.admin, { overridePoints: 10 });

    expect(res.statusCode).toBe(200);
    expect(points()).toBe(10 * 2 + 10 * 2); // ten starters at 2, the captain's 10 doubled
  });

  it('scores nothing for a matchday that is still open', async () => {
    const { t, fixture, captain, points } = await scoredSeason(false);
    await t.put(`/api/admin/fixtures/${fixture}/players/${captain}/stats`, t.admin, { overridePoints: 10 });
    expect(points()).toBeUndefined();
  });
});
