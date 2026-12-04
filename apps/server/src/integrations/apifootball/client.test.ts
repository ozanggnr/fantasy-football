import { describe, expect, it, vi } from 'vitest';
import { apiFixture, apiFixturePlayers, apiSquad, ARSENAL, envelope, fakeFetch, pathIs, PSG } from '../../test/apifootball-data';
import { ApiFootballClient, ApiFootballError } from './client';

const KEY = 'test-key-not-real';

function clientWith(routes: Parameters<typeof fakeFetch>[0], options: Partial<ConstructorParameters<typeof ApiFootballClient>[0]> = {}) {
  const fake = fakeFetch(routes);
  const client = new ApiFootballClient({ apiKey: KEY, fetchImpl: fake.fetch, minIntervalMs: 0, ...options });
  return { client, fake };
}

describe('ApiFootballClient requests', () => {
  it('sends the api key header and league/season query to /fixtures', async () => {
    const { client, fake } = clientWith([{ match: pathIs('/fixtures'), body: envelope([apiFixture({ id: 1, date: '2026-09-15T19:00:00Z' })]) }]);
    const items = await client.getFixtures({ league: 2, season: 2026 });
    expect(items).toHaveLength(1);
    expect(items[0]?.fixture.id).toBe(1);
    const call = fake.calls[0];
    expect(call?.url.origin).toBe('https://v3.football.api-sports.io');
    expect(call?.url.searchParams.get('league')).toBe('2');
    expect(call?.url.searchParams.get('season')).toBe('2026');
    expect(call?.headers['x-apisports-key']).toBe(KEY);
  });

  it('fetches a team squad with the team id', async () => {
    const { client, fake } = clientWith([
      { match: pathIs('/players/squads'), body: envelope([apiSquad(ARSENAL, [{ id: 7, name: 'Saka', position: 'Attacker' }])]) },
    ]);
    const squad = await client.getSquad(ARSENAL.id);
    expect(squad?.players[0]?.name).toBe('Saka');
    expect(fake.calls[0]?.url.searchParams.get('team')).toBe(String(ARSENAL.id));
  });

  it('returns undefined for an empty squad response', async () => {
    const { client } = clientWith([{ match: pathIs('/players/squads'), body: envelope([]) }]);
    await expect(client.getSquad(1)).resolves.toBeUndefined();
  });

  it('fetches per-fixture player stats', async () => {
    const { client, fake } = clientWith([
      {
        match: pathIs('/fixtures/players'),
        body: envelope([apiFixturePlayers(ARSENAL, [{ id: 7, name: 'Saka', position: 'F', minutes: 90, goals: 1 }]), apiFixturePlayers(PSG, [])]),
      },
    ]);
    const teams = await client.getFixturePlayers(99);
    expect(teams).toHaveLength(2);
    expect(teams[0]?.players[0]?.statistics[0]?.goals.total).toBe(1);
    expect(fake.calls[0]?.url.searchParams.get('fixture')).toBe('99');
  });

  it('records the remaining daily requests from response headers', async () => {
    const { client } = clientWith([
      { match: pathIs('/fixtures'), headers: { 'x-ratelimit-requests-remaining': '42' }, body: envelope([]) },
    ]);
    expect(client.requestsRemaining).toBeUndefined();
    await client.getFixtures({ league: 2, season: 2026 });
    expect(client.requestsRemaining).toBe(42);
  });
});

describe('ApiFootballClient errors', () => {
  const failing = (errors: unknown) => clientWith([{ match: pathIs('/fixtures'), body: envelope([], { errors }) }]).client;

  it('maps a plan restriction to kind "plan" and keeps the API message', async () => {
    const message = 'Free plans do not have access to this season, try from 2022 to 2024.';
    const error = await failing({ plan: message }).getFixtures({ league: 2, season: 2026 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiFootballError);
    expect(error).toMatchObject({ kind: 'plan' });
    expect((error as Error).message).toContain('2022 to 2024');
  });

  it.each([
    [{ requests: 'You have reached the request limit for the day.' }, 'daily_limit'],
    [{ rateLimit: 'Too many requests. Your rate limit is 10 requests per minute.' }, 'rate_limit'],
    [{ token: 'Error/Missing application key.' }, 'auth'],
    [{ something: 'else' }, 'invalid_request'],
  ])('maps %j to kind %s', async (errors, kind) => {
    await expect(failing(errors).getFixtures({ league: 2, season: 2026 })).rejects.toMatchObject({ kind });
  });

  it('maps a non-200 HTTP status to kind "http"', async () => {
    const { client } = clientWith([{ match: pathIs('/fixtures'), status: 500, body: { message: 'boom' } }]);
    await expect(client.getFixtures({ league: 2, season: 2026 })).rejects.toMatchObject({ kind: 'http' });
  });

  it('maps a malformed body to kind "invalid_response"', async () => {
    const { client } = clientWith([{ match: pathIs('/fixtures'), body: { errors: [], response: 'not-an-array' } }]);
    await expect(client.getFixtures({ league: 2, season: 2026 })).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('maps a thrown fetch to kind "network"', async () => {
    const client = new ApiFootballClient({
      apiKey: KEY,
      minIntervalMs: 0,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    await expect(client.getFixtures({ league: 2, season: 2026 })).rejects.toMatchObject({ kind: 'network' });
  });

  it('never puts the api key in an error message', async () => {
    const { client } = clientWith([{ match: pathIs('/fixtures'), status: 500, body: {} }]);
    const error = (await client.getFixtures({ league: 2, season: 2026 }).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain(KEY);
  });
});

describe('ApiFootballClient budget and pacing', () => {
  it('refuses to call once remaining requests fall to the reserve, without hitting the network', async () => {
    const { client, fake } = clientWith(
      [{ match: pathIs('/fixtures'), headers: { 'x-ratelimit-requests-remaining': '5' }, body: envelope([]) }],
      { reserve: 5 },
    );
    await client.getFixtures({ league: 2, season: 2026 });
    await expect(client.getFixtures({ league: 2, season: 2026 })).rejects.toMatchObject({ kind: 'budget' });
    expect(fake.calls).toHaveLength(1);
  });

  it('waits between calls to respect the per-minute limit', async () => {
    let clock = 1_000;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const { client } = clientWith([{ match: pathIs('/fixtures'), body: envelope([]) }], {
      minIntervalMs: 6_000,
      sleep,
      now: () => clock,
    });
    await client.getFixtures({ league: 2, season: 2026 });
    expect(sleep).not.toHaveBeenCalled();
    clock += 2_000;
    await client.getFixtures({ league: 2, season: 2026 });
    expect(sleep).toHaveBeenCalledWith(4_000);
  });
});
