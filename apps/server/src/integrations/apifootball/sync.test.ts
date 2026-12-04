import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPrice } from '@ffp/shared';
import { openDb, runMigrations, type OpenedDb } from '../../db/client';
import {
  apiFixture,
  apiFixturePlayers,
  apiSquad,
  ARSENAL,
  BAYERN,
  PSG,
  REAL_MADRID,
} from '../../test/apifootball-data';
import { ApiFootballError, type ApiFootballSource } from './client';
import { fixturesNeedingStats, refreshMatchdayStatuses, syncFixtureStats, syncFixtures, syncPlayers } from './sync';

let opened: OpenedDb;

beforeEach(() => {
  opened = openDb(':memory:');
  runMigrations(opened);
});

afterEach(() => opened.close());

function stubSource(overrides: Partial<ApiFootballSource> = {}): ApiFootballSource {
  return {
    getFixtures: vi.fn(async () => []),
    getTeams: vi.fn(async () => []),
    getSquad: vi.fn(async () => undefined),
    getFixturePlayers: vi.fn(async () => []),
    ...overrides,
  };
}

const rows = <T>(sql: string, ...params: unknown[]): T[] => opened.sqlite.prepare(sql).all(...params) as T[];
const count = (table: string): number => (opened.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const NOW = new Date('2026-09-01T12:00:00Z');
const opts = { league: 2, season: 2026, now: NOW };

describe('syncFixtures', () => {
  const source = (fixtures: ReturnType<typeof apiFixture>[]) => stubSource({ getFixtures: vi.fn(async () => fixtures) });

  it('creates matchdays and fixtures, with lockAt at the first kickoff', async () => {
    const result = await syncFixtures(
      opened.db,
      source([
        apiFixture({ id: 1, date: '2026-09-16T19:00:00Z' }),
        apiFixture({ id: 2, date: '2026-09-15T16:45:00Z', home: ARSENAL, away: PSG }),
      ]),
      opts,
    );
    expect(result).toEqual({ matchdays: 1, fixtures: 2 });
    const [md] = rows<{ round: string; first_kickoff: number; lock_at: number; status: string; sort_order: number }>(
      'SELECT * FROM matchdays',
    );
    expect(md?.round).toBe('League Stage - 1');
    expect(md?.first_kickoff).toBe(new Date('2026-09-15T16:45:00Z').getTime());
    expect(md?.lock_at).toBe(md?.first_kickoff);
    expect(md?.status).toBe('upcoming');
    expect(md?.sort_order).toBe(1);
    expect(count('fixtures')).toBe(2);
  });

  it('is idempotent: syncing twice does not duplicate rows', async () => {
    const src = source([apiFixture({ id: 1, date: '2026-09-15T19:00:00Z' })]);
    await syncFixtures(opened.db, src, opts);
    await syncFixtures(opened.db, src, opts);
    expect(count('matchdays')).toBe(1);
    expect(count('fixtures')).toBe(1);
  });

  it('updates status and score on a later sync', async () => {
    await syncFixtures(opened.db, source([apiFixture({ id: 1, date: '2026-09-15T19:00:00Z' })]), opts);
    await syncFixtures(
      opened.db,
      source([apiFixture({ id: 1, date: '2026-09-15T19:00:00Z', status: 'FT', goals: { home: 2, away: 1 } })]),
      { ...opts, now: new Date('2026-09-16T08:00:00Z') },
    );
    const [fx] = rows<{ status: string; home_goals: number; away_goals: number }>('SELECT * FROM fixtures');
    expect(fx).toMatchObject({ status: 'FT', home_goals: 2, away_goals: 1 });
    expect(rows<{ status: string }>('SELECT status FROM matchdays')[0]?.status).toBe('finished');
  });

  it('moves lockAt when the first kickoff is rescheduled', async () => {
    await syncFixtures(opened.db, source([apiFixture({ id: 1, date: '2026-09-15T19:00:00Z' })]), opts);
    await syncFixtures(opened.db, source([apiFixture({ id: 1, date: '2026-09-15T21:00:00Z' })]), opts);
    const [md] = rows<{ lock_at: number }>('SELECT lock_at FROM matchdays');
    expect(md?.lock_at).toBe(new Date('2026-09-15T21:00:00Z').getTime());
  });

  it('creates one matchday per leg for a two-legged round', async () => {
    await syncFixtures(
      opened.db,
      source([
        apiFixture({ id: 1, date: '2027-02-17T20:00:00Z', round: 'Round of 16' }),
        apiFixture({ id: 2, date: '2027-03-10T20:00:00Z', round: 'Round of 16' }),
      ]),
      opts,
    );
    expect(rows<{ round: string }>('SELECT round FROM matchdays ORDER BY sort_order').map((r) => r.round)).toEqual([
      'Round of 16 - leg 1',
      'Round of 16 - leg 2',
    ]);
  });
});

describe('refreshMatchdayStatuses', () => {
  it('moves matchdays through upcoming, live and finished by the clock and fixture statuses', async () => {
    await syncFixtures(opened.db, stubSource({ getFixtures: vi.fn(async () => [apiFixture({ id: 1, date: '2026-09-15T19:00:00Z' })]) }), opts);
    const status = () => rows<{ status: string }>('SELECT status FROM matchdays')[0]?.status;

    refreshMatchdayStatuses(opened.db, new Date('2026-09-15T18:00:00Z'));
    expect(status()).toBe('upcoming');
    refreshMatchdayStatuses(opened.db, new Date('2026-09-15T19:30:00Z'));
    expect(status()).toBe('live');
    opened.sqlite.prepare("UPDATE fixtures SET status = 'FT'").run();
    refreshMatchdayStatuses(opened.db, new Date('2026-09-15T22:00:00Z'));
    expect(status()).toBe('finished');
  });
});

describe('syncPlayers', () => {
  const teams = [{ team: ARSENAL }, { team: PSG }];

  it('stores players with mapped positions and club, skipping non-player positions', async () => {
    const source = stubSource({
      getTeams: vi.fn(async () => teams),
      getSquad: vi.fn(async (teamId: number) =>
        teamId === ARSENAL.id
          ? apiSquad(ARSENAL, [
              { id: 1, name: 'Raya', position: 'Goalkeeper' },
              { id: 2, name: 'Saka', position: 'Attacker' },
              { id: 3, name: 'Coach Guy', position: null },
            ])
          : apiSquad(PSG, [{ id: 4, name: 'Vitinha', position: 'Midfielder' }]),
      ),
    });
    const result = await syncPlayers(opened.db, source, opts);
    expect(result).toEqual({ teams: 2, players: 3, incomplete: false });
    expect(
      rows<{ api_id: number; name: string; club: string; position: string }>('SELECT api_id, name, club, position FROM players ORDER BY api_id'),
    ).toEqual([
      { api_id: 1, name: 'Raya', club: 'Arsenal', position: 'GK' },
      { api_id: 2, name: 'Saka', club: 'Arsenal', position: 'FWD' },
      { api_id: 4, name: 'Vitinha', club: 'Paris Saint Germain', position: 'MID' },
    ]);
  });

  it('skips clubs already stored when asked, so a later run only costs requests for the missing ones', async () => {
    const getSquad = vi.fn(async (teamId: number) =>
      teamId === ARSENAL.id
        ? apiSquad(ARSENAL, [{ id: 2, name: 'Saka', position: 'Attacker' }])
        : apiSquad(PSG, [{ id: 4, name: 'Vitinha', position: 'Midfielder' }]),
    );
    await syncPlayers(opened.db, stubSource({ getTeams: vi.fn(async () => [{ team: ARSENAL }]), getSquad }), opts);
    getSquad.mockClear();

    const result = await syncPlayers(
      opened.db,
      stubSource({ getTeams: vi.fn(async () => teams), getSquad }),
      { ...opts, skipKnownClubs: true },
    );

    expect(getSquad.mock.calls.map(([id]) => id)).toEqual([PSG.id]);
    expect(result).toEqual({ teams: 1, players: 1, incomplete: false });
    expect(rows<{ n: number }>('SELECT count(*) AS n FROM players')[0]?.n).toBe(2);
  });

  it('leaves stored prices alone when skipping known clubs', async () => {
    const source = stubSource({
      getTeams: vi.fn(async () => [{ team: ARSENAL }]),
      getSquad: vi.fn(async () => apiSquad(ARSENAL, [{ id: 2, name: 'Saka', position: 'Attacker' }])),
    });
    await syncPlayers(opened.db, source, opts);
    opened.sqlite.prepare('UPDATE players SET price = 123 WHERE api_id = 2').run();

    await syncPlayers(opened.db, source, { ...opts, skipKnownClubs: true });

    expect(rows<{ price: number }>('SELECT price FROM players WHERE api_id = 2')[0]?.price).toBe(123);
  });

  it('stores shirt number, photo and a default price from position and club', async () => {
    const source = stubSource({
      getTeams: vi.fn(async () => [{ team: ARSENAL }]),
      getSquad: vi.fn(async () => apiSquad(ARSENAL, [{ id: 2, name: 'Saka', position: 'Attacker' }])),
    });
    await syncPlayers(opened.db, source, opts);
    expect(
      rows<{ shirt_number: number | null; photo_url: string | null; price: number }>('SELECT shirt_number, photo_url, price FROM players'),
    ).toEqual([{ shirt_number: 1, photo_url: 'https://example.test/p/2.png', price: defaultPrice('FWD', 'Arsenal') }]);
  });

  it('falls back to the API-Football image and a null number when the API gives neither', async () => {
    const withoutExtras = (squad: ReturnType<typeof apiSquad>) => ({
      ...squad,
      players: squad.players.map(({ number: _number, photo: _photo, ...rest }) => rest),
    });
    const source = stubSource({
      getTeams: vi.fn(async () => [{ team: ARSENAL }]),
      getSquad: vi.fn(async () => withoutExtras(apiSquad(ARSENAL, [{ id: 2, name: 'Saka', position: 'Attacker' }]))),
    });
    await syncPlayers(opened.db, source, opts);
    expect(rows<{ shirt_number: number | null; photo_url: string }>('SELECT shirt_number, photo_url FROM players')).toEqual([
      { shirt_number: null, photo_url: 'https://media.api-sports.io/football/players/2.png' },
    ]);
  });

  it('reprices a player who moves to another club', async () => {
    const make = (club: typeof ARSENAL) =>
      stubSource({
        getTeams: vi.fn(async () => [{ team: club }]),
        getSquad: vi.fn(async () => apiSquad(club, [{ id: 2, name: 'Saka', position: 'Attacker' }])),
      });
    await syncPlayers(opened.db, make(ARSENAL), opts);
    await syncPlayers(opened.db, make({ id: 999, name: 'Small Town FC' }), opts);
    expect(rows<{ price: number }>('SELECT price FROM players')[0]?.price).toBe(defaultPrice('FWD', 'Small Town FC'));
  });

  it('is idempotent and updates a player who changed club', async () => {
    const make = (club: typeof ARSENAL) =>
      stubSource({
        getTeams: vi.fn(async () => [{ team: club }]),
        getSquad: vi.fn(async () => apiSquad(club, [{ id: 2, name: 'Saka', position: 'Attacker' }])),
      });
    await syncPlayers(opened.db, make(ARSENAL), opts);
    await syncPlayers(opened.db, make(BAYERN), opts);
    expect(count('players')).toBe(1);
    expect(rows<{ club: string }>('SELECT club FROM players')[0]?.club).toBe('Bayern Munich');
  });

  it('keeps progress and reports incomplete when the request budget runs out mid-sync', async () => {
    const getSquad = vi
      .fn<(teamId: number) => Promise<ReturnType<typeof apiSquad> | undefined>>()
      .mockResolvedValueOnce(apiSquad(ARSENAL, [{ id: 2, name: 'Saka', position: 'Attacker' }]))
      .mockRejectedValueOnce(new ApiFootballError('budget', 'Out of daily requests'));
    const result = await syncPlayers(opened.db, stubSource({ getTeams: vi.fn(async () => teams), getSquad }), opts);
    expect(result).toEqual({ teams: 1, players: 1, incomplete: true });
    expect(count('players')).toBe(1);
  });

  it('rethrows errors that are not about limits', async () => {
    const source = stubSource({
      getTeams: vi.fn(async () => teams),
      getSquad: vi.fn(async () => {
        throw new ApiFootballError('auth', 'bad key');
      }),
    });
    await expect(syncPlayers(opened.db, source, opts)).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('syncFixtureStats', () => {
  async function seed() {
    await syncFixtures(
      opened.db,
      stubSource({
        getFixtures: vi.fn(async () => [
          apiFixture({ id: 500, date: '2026-09-15T19:00:00Z', status: 'FT', goals: { home: 2, away: 0 }, home: ARSENAL, away: PSG }),
        ]),
      }),
      { ...opts, now: new Date('2026-09-16T08:00:00Z') },
    );
    await syncPlayers(
      opened.db,
      stubSource({
        getTeams: vi.fn(async () => [{ team: ARSENAL }]),
        getSquad: vi.fn(async () =>
          apiSquad(ARSENAL, [
            { id: 1, name: 'Raya', position: 'Goalkeeper' },
            { id: 2, name: 'Saka', position: 'Attacker' },
          ]),
        ),
      }),
      opts,
    );
    const fixtureId = (rows<{ id: number }>('SELECT id FROM fixtures')[0] as { id: number }).id;
    return fixtureId;
  }

  const statsSource = (goals: number) =>
    stubSource({
      getFixturePlayers: vi.fn(async () => [
        apiFixturePlayers(ARSENAL, [
          { id: 1, name: 'Raya', position: 'G', minutes: 90, saves: 3 },
          { id: 2, name: 'Saka', position: 'F', minutes: 80, goals },
          { id: 999, name: 'Unknown Kid', position: 'M', minutes: 10 },
        ]),
      ]),
    });

  it('upserts stats for known players and counts unknown ones', async () => {
    const fixtureId = await seed();
    const source = statsSource(1);
    const result = await syncFixtureStats(opened.db, source, fixtureId);
    expect(result).toEqual({ upserted: 2, skippedUnknown: 1 });
    expect(source.getFixturePlayers).toHaveBeenCalledWith(500);
    const saka = rows<{ goals: number; minutes: number; clean_sheet: number }>(
      'SELECT s.goals, s.minutes, s.clean_sheet FROM player_stats s JOIN players p ON p.id = s.player_id WHERE p.api_id = 2',
    )[0];
    expect(saka).toMatchObject({ goals: 1, minutes: 80, clean_sheet: 1 });
  });

  it('updates stats on re-sync but never overwrites an admin override', async () => {
    const fixtureId = await seed();
    await syncFixtureStats(opened.db, statsSource(1), fixtureId);
    opened.sqlite.prepare('UPDATE player_stats SET override_points = 12').run();
    await syncFixtureStats(opened.db, statsSource(2), fixtureId);
    const row = rows<{ goals: number; override_points: number }>(
      'SELECT s.goals, s.override_points FROM player_stats s JOIN players p ON p.id = s.player_id WHERE p.api_id = 2',
    )[0];
    expect(row).toEqual({ goals: 2, override_points: 12 });
    expect(count('player_stats')).toBe(2);
  });

  it('rejects an unknown fixture id', async () => {
    await expect(syncFixtureStats(opened.db, stubSource(), 12345)).rejects.toThrow(/fixture/i);
  });
});

describe('fixturesNeedingStats', () => {
  it('returns final fixtures that have no stats yet', async () => {
    await syncFixtures(
      opened.db,
      stubSource({
        getFixtures: vi.fn(async () => [
          apiFixture({ id: 1, date: '2026-09-15T19:00:00Z', status: 'FT', goals: { home: 1, away: 0 } }),
          apiFixture({ id: 2, date: '2026-09-15T19:00:00Z', status: '2H', home: ARSENAL, away: PSG }),
          apiFixture({ id: 3, date: '2026-09-16T19:00:00Z', status: 'NS', home: BAYERN, away: REAL_MADRID }),
        ]),
      }),
      { ...opts, now: new Date('2026-09-16T08:00:00Z') },
    );
    const needing = fixturesNeedingStats(opened.db);
    expect(needing.map((f) => f.apiId)).toEqual([1]);
  });
});

describe('switching from football-data.org to API-Football', () => {
  /** What football-data.org stored: negative ids and its own club spellings. */
  const legacySource = (overrides: Partial<ApiFootballSource>): ApiFootballSource & { idSpace: 'football-data' } => ({
    ...stubSource(overrides),
    idSpace: 'football-data',
  });

  const legacyPlayers = async () => {
    await syncPlayers(
      opened.db,
      legacySource({
        getTeams: vi.fn(async () => [{ team: { id: 86, name: 'Real Madrid CF' } }]),
        getSquad: vi.fn(async () => ({
          team: { id: 86, name: 'Real Madrid CF' },
          players: [
            { id: -10, name: 'Thibaut Courtois', position: 'Goalkeeper', photo: null, number: null },
            { id: -11, name: 'Vinícius Júnior', position: 'Attacker', photo: null, number: null },
          ],
        })),
      }),
      opts,
    );
  };

  const apiFootballSquad = stubSource({
    getTeams: vi.fn(async () => [{ team: REAL_MADRID }]),
    getSquad: vi.fn(async () =>
      apiSquad(REAL_MADRID, [
        { id: 100, name: 'T. Courtois', position: 'Goalkeeper' },
        { id: 101, name: 'Vinicius Junior', position: 'Attacker' },
        { id: 102, name: 'New Signing', position: 'Midfielder' },
      ]),
    ),
  });

  it('does not treat a club as already synced when it only has football-data.org players', async () => {
    await legacyPlayers();

    await syncPlayers(opened.db, apiFootballSquad, { ...opts, skipKnownClubs: true });

    expect(apiFootballSquad.getSquad).toHaveBeenCalledTimes(1);
  });

  it('keeps the football-data.org source from refetching its own clubs on every start', async () => {
    await legacyPlayers();
    const again = legacySource({ getTeams: vi.fn(async () => [{ team: { id: 86, name: 'Real Madrid CF' } }]) });

    await syncPlayers(opened.db, again, { ...opts, skipKnownClubs: true });

    expect(again.getSquad).not.toHaveBeenCalled();
  });

  it('gives existing players their API-Football id and keeps their row and price', async () => {
    await legacyPlayers();
    const before = rows<{ id: number; api_id: number }>('SELECT id, api_id FROM players ORDER BY id');
    opened.sqlite.prepare('UPDATE players SET price = 99 WHERE api_id = -10').run();

    await syncPlayers(opened.db, apiFootballSquad, { ...opts, skipKnownClubs: true });

    const after = rows<{ id: number; api_id: number; price: number; name: string }>('SELECT id, api_id, price, name FROM players ORDER BY id');
    expect(after.map((p) => p.api_id)).toEqual([100, 101, 102]);
    expect(after.slice(0, 2).map((p) => p.id)).toEqual(before.map((p) => p.id));
    expect(after[0]?.price).toBe(99);
    expect(count('players')).toBe(3);
  });

  it('gives existing fixtures their API-Football id instead of adding a second copy', async () => {
    await syncFixtures(
      opened.db,
      legacySource({
        getFixtures: vi.fn(async () => [
          apiFixture({
            id: -5,
            date: '2026-12-09T20:00:00Z',
            round: 'League Stage - 6',
            home: { id: -86, name: 'Real Madrid CF' },
            away: { id: -5, name: 'FC Bayern München' },
          }),
        ]),
      }),
      opts,
    );
    const [legacyRow] = rows<{ id: number }>('SELECT id FROM fixtures');

    await syncFixtures(
      opened.db,
      stubSource({
        getFixtures: vi.fn(async () => [
          apiFixture({ id: 900, date: '2026-12-09T20:00:00Z', round: 'League Stage - 6', home: REAL_MADRID, away: BAYERN, status: 'FT', goals: { home: 2, away: 1 } }),
        ]),
      }),
      opts,
    );

    const all = rows<{ id: number; api_id: number; home_team_api_id: number; status: string }>('SELECT id, api_id, home_team_api_id, status FROM fixtures');
    expect(all).toEqual([{ id: legacyRow?.id, api_id: 900, home_team_api_id: 541, status: 'FT' }]);
    expect(count('matchdays')).toBe(1);
  });
});
