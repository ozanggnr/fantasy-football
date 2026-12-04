/** Builders for API-Football v3 response shapes, plus a recording fake fetch. Test support only. */

export interface TeamRef {
  id: number;
  name: string;
}

export const REAL_MADRID: TeamRef = { id: 541, name: 'Real Madrid' };
export const BAYERN: TeamRef = { id: 157, name: 'Bayern Munich' };
export const ARSENAL: TeamRef = { id: 42, name: 'Arsenal' };
export const PSG: TeamRef = { id: 85, name: 'Paris Saint Germain' };

export function envelope<T>(response: T[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    get: 'test',
    parameters: {},
    errors: [],
    results: response.length,
    paging: { current: 1, total: 1 },
    response,
    ...overrides,
  };
}

export interface FixtureInput {
  id: number;
  date: string;
  round?: string;
  home?: TeamRef;
  away?: TeamRef;
  status?: string;
  goals?: { home: number | null; away: number | null };
}

export function apiFixture(input: FixtureInput) {
  return {
    fixture: {
      id: input.id,
      date: input.date,
      timestamp: Math.floor(new Date(input.date).getTime() / 1000),
      status: { short: input.status ?? 'NS' },
    },
    league: { id: 2, season: 2026, round: input.round ?? 'League Stage - 1' },
    teams: { home: input.home ?? REAL_MADRID, away: input.away ?? BAYERN },
    goals: input.goals ?? { home: null, away: null },
  };
}

export function apiSquad(team: TeamRef, players: Array<{ id: number; name: string; position: string | null }>) {
  return {
    team: { ...team, logo: 'https://example.test/logo.png' },
    players: players.map((p) => ({ ...p, age: 25, number: 1, photo: `https://example.test/p/${p.id}.png` })),
  };
}

export interface PlayerStatInput {
  id: number;
  name: string;
  position: string;
  minutes: number | null;
  goals?: number | null;
  assists?: number | null;
  saves?: number | null;
  conceded?: number | null;
  yellow?: number | null;
  red?: number | null;
  penMissed?: number | null;
  penSaved?: number | null;
}

export function apiPlayerStat(p: PlayerStatInput) {
  return {
    player: { id: p.id, name: p.name, photo: `https://example.test/p/${p.id}.png` },
    statistics: [
      {
        games: { minutes: p.minutes, position: p.position },
        goals: { total: p.goals ?? null, conceded: p.conceded ?? null, assists: p.assists ?? null, saves: p.saves ?? null },
        cards: { yellow: p.yellow ?? 0, red: p.red ?? 0 },
        penalty: { missed: p.penMissed ?? null, saved: p.penSaved ?? null },
      },
    ],
  };
}

export function apiFixturePlayers(team: TeamRef, players: PlayerStatInput[]) {
  return { team: { ...team, logo: 'https://example.test/logo.png' }, players: players.map(apiPlayerStat) };
}

export interface FakeRoute {
  /** Matches when this returns true for the request URL. */
  match: (url: URL) => boolean;
  status?: number;
  headers?: Record<string, string>;
  body: unknown;
}

export interface FakeFetch {
  fetch: typeof fetch;
  calls: Array<{ url: URL; headers: Record<string, string> }>;
}

/** Recording fake fetch. Unmatched requests answer 404 so a missing route fails loudly. */
export function fakeFetch(routes: FakeRoute[]): FakeFetch {
  const calls: FakeFetch['calls'] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const route = routes.find((r) => r.match(url));
    if (!route) return new Response(JSON.stringify({ message: 'no fake route' }), { status: 404 });
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { 'content-type': 'application/json', ...(route.headers ?? {}) },
    });
  };
  return { fetch: impl as typeof fetch, calls };
}

export const pathIs = (path: string) => (url: URL) => url.pathname === path;
