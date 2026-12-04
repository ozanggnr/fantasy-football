import { describe, expect, it, vi } from 'vitest';
import { ApiFootballError } from '../apifootball/client';
import { FootballDataClient, roundOf, statusOf } from './client';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const noSleep = (): Promise<void> => Promise.resolve();

function clientWith(fetchImpl: typeof fetch, extra: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
  return new FootballDataClient({ token: 'secret-token', fetchImpl, sleep: extra.sleep ?? noSleep, now: extra.now });
}

const match = (overrides: Record<string, unknown> = {}) => ({
  id: 575323,
  utcDate: '2026-09-08T16:45:00Z',
  status: 'FINISHED',
  matchday: 1,
  stage: 'LEAGUE_STAGE',
  homeTeam: { id: 851, name: 'Club Brugge KV' },
  awayTeam: { id: 5, name: 'FC Bayern München' },
  score: { winner: 'AWAY_TEAM', duration: 'REGULAR', fullTime: { home: 2, away: 3 }, halfTime: { home: 1, away: 3 } },
  ...overrides,
});

describe('FootballDataClient', () => {
  it('maps matches to API-Football fixtures with negated ids and sends the token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ matches: [match()] }));

    const fixtures = await clientWith(fetchImpl as unknown as typeof fetch).getFixtures({ season: 2026 });

    expect(fixtures).toEqual([
      {
        fixture: { id: -575323, date: '2026-09-08T16:45:00Z', status: { short: 'FT' } },
        league: { round: 'League Stage - 1' },
        teams: { home: { id: -851, name: 'Club Brugge KV' }, away: { id: -5, name: 'FC Bayern München' } },
        goals: { home: 2, away: 3 },
      },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe('/v4/competitions/CL/matches');
    expect(url.searchParams.get('season')).toBe('2026');
    expect((init.headers as Record<string, string>)['X-Auth-Token']).toBe('secret-token');
  });

  it('skips knockout matches whose teams are not decided yet', async () => {
    const undecided = match({ id: 2, homeTeam: { id: null, name: null } });
    const fetchImpl = vi.fn(async () => jsonResponse({ matches: [undecided, match()] }));

    const fixtures = await clientWith(fetchImpl as unknown as typeof fetch).getFixtures({ season: 2026 });

    expect(fixtures.map((f) => f.fixture.id)).toEqual([-575323]);
  });

  it('returns real team ids from getTeams and maps a squad with negated player ids', async () => {
    const responses = [
      { teams: [{ id: 851, name: 'Club Brugge KV' }] },
      {
        id: 851,
        name: 'Club Brugge KV',
        squad: [
          { id: 3470, name: 'Yann Sommer', position: 'Goalkeeper' },
          { id: 1, name: 'A Winger', position: 'Left Winger' },
          { id: 2, name: 'No Position', position: null },
        ],
      },
    ];
    const fetchImpl = vi.fn(async () => jsonResponse(responses.shift()));
    const client = clientWith(fetchImpl as unknown as typeof fetch);

    const teams = await client.getTeams({ season: 2026 });
    const squad = await client.getSquad(teams[0]?.team.id ?? 0);

    expect(teams).toEqual([{ team: { id: 851, name: 'Club Brugge KV' } }]);
    expect(squad?.players).toEqual([
      { id: -3470, name: 'Yann Sommer', position: 'Goalkeeper', photo: null, number: null },
      { id: -1, name: 'A Winger', position: 'Attacker', photo: null, number: null },
      { id: -2, name: 'No Position', position: null, photo: null, number: null },
    ]);
  });

  it('says plainly that player statistics are not available', async () => {
    const client = clientWith(vi.fn() as unknown as typeof fetch);

    await expect(client.getFixturePlayers()).rejects.toMatchObject({ kind: 'plan' });
  });

  it.each([
    [429, 'rate_limit'],
    [401, 'auth'],
    [403, 'auth'],
    [500, 'http'],
  ])('turns HTTP %i into a %s error', async (status, kind) => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, status));

    await expect(clientWith(fetchImpl as unknown as typeof fetch).getTeams({ season: 2026 })).rejects.toMatchObject({ kind });
  });

  it('rejects an unexpected response shape and an unreachable server', async () => {
    const odd = vi.fn(async () => jsonResponse({ nope: true }));
    const down = vi.fn(async () => {
      throw new Error('offline');
    });

    await expect(clientWith(odd as unknown as typeof fetch).getTeams({ season: 2026 })).rejects.toMatchObject({ kind: 'invalid_response' });
    const error = await clientWith(down as unknown as typeof fetch)
      .getTeams({ season: 2026 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiFootballError);
    expect((error as ApiFootballError).kind).toBe('network');
  });

  it('waits between calls to stay inside 10 a minute', async () => {
    let clock = 1_000_000;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const fetchImpl = vi.fn(async () => jsonResponse({ teams: [] }));
    const client = clientWith(fetchImpl as unknown as typeof fetch, { now: () => clock, sleep });

    await client.getTeams({ season: 2026 });
    await client.getTeams({ season: 2026 });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0]?.[0]).toBeGreaterThan(6_000);
  });
});

describe('statusOf', () => {
  it.each([
    ['FINISHED', 'REGULAR', 'FT'],
    ['FINISHED', 'EXTRA_TIME', 'AET'],
    ['FINISHED', 'PENALTY_SHOOTOUT', 'PEN'],
    ['TIMED', null, 'NS'],
    ['IN_PLAY', null, '1H'],
    ['POSTPONED', null, 'PST'],
    ['CANCELLED', null, 'CANC'],
    ['SOMETHING_NEW', null, 'NS'],
  ])('maps %s (%s) to %s', (status, duration, expected) => {
    expect(statusOf(status, duration)).toBe(expected);
  });
});

describe('roundOf', () => {
  it('numbers league-stage rounds and names knockout rounds', () => {
    expect(roundOf('LEAGUE_STAGE', 6)).toBe('League Stage - 6');
    expect(roundOf('LAST_16', 1)).toBe('Round of 16');
    expect(roundOf('PLAYOFFS', null)).toBe('Knockout Round Play-offs');
    expect(roundOf('THIRD_PLACE', null)).toBe('third place');
  });
});
