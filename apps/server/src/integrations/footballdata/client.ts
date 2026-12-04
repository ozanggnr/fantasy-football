import { z } from 'zod';
import { ApiFootballError, type ApiFootballSource } from '../apifootball/client';
import type { FixtureItem, FixturePlayersItem, SquadItem, TeamItem } from '../apifootball/schemas';

/**
 * football-data.org as a source of the calendar, results and squads, shaped like API-Football so the
 * existing sync code runs on it unchanged. Its free plan has no player statistics, so `getFixturePlayers`
 * always says so.
 *
 * Its ids live in a different number space than API-Football's, so fixture, team and player ids are stored
 * negated. That keeps the two sources from ever claiming the same `api_id`, and tells the stats code a
 * fixture is not one it can ask API-Football about. `getSquad` takes the real (positive) team id.
 */

export interface FootballDataClientOptions {
  token: string;
  /** Competition code, e.g. CL for the UEFA Champions League. */
  competition?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Free plan: 10 calls a minute. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const DEFAULT_BASE_URL = 'https://api.football-data.org';
const DEFAULT_COMPETITION = 'CL';
const DEFAULT_MIN_INTERVAL_MS = 6_500;

const teamSchema = z.object({ id: z.number().nullable(), name: z.string().nullable() });

const matchSchema = z.object({
  id: z.number(),
  utcDate: z.string(),
  status: z.string(),
  matchday: z.number().nullish(),
  stage: z.string(),
  homeTeam: teamSchema,
  awayTeam: teamSchema,
  score: z.object({
    duration: z.string().nullish(),
    fullTime: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
  }),
});

const matchesBody = z.object({ matches: z.array(matchSchema) });
const teamsBody = z.object({ teams: z.array(z.object({ id: z.number(), name: z.string() })) });
const squadBody = z.object({
  id: z.number(),
  name: z.string(),
  squad: z.array(z.object({ id: z.number(), name: z.string(), position: z.string().nullable() })),
});

export const negatedId = (id: number): number => -id;

const STATUS: Readonly<Record<string, string>> = {
  SCHEDULED: 'NS',
  TIMED: 'NS',
  IN_PLAY: '1H',
  PAUSED: 'HT',
  SUSPENDED: 'SUSP',
  POSTPONED: 'PST',
  CANCELLED: 'CANC',
  AWARDED: 'AWD',
};

const STAGE_LABEL: Readonly<Record<string, string>> = {
  PLAYOFFS: 'Knockout Round Play-offs',
  LAST_16: 'Round of 16',
  QUARTER_FINALS: 'Quarter-finals',
  SEMI_FINALS: 'Semi-finals',
  FINAL: 'Final',
};

/** football-data.org position names to the ones the shared mapper knows. */
const POSITION: Readonly<Record<string, string>> = {
  Goalkeeper: 'Goalkeeper',
  Defence: 'Defender',
  'Centre-Back': 'Defender',
  'Left-Back': 'Defender',
  'Right-Back': 'Defender',
  Midfield: 'Midfielder',
  'Defensive Midfield': 'Midfielder',
  'Central Midfield': 'Midfielder',
  'Attacking Midfield': 'Midfielder',
  Offence: 'Attacker',
  'Left Winger': 'Attacker',
  'Right Winger': 'Attacker',
  'Centre-Forward': 'Attacker',
};

export function statusOf(status: string, duration: string | null | undefined): string {
  if (status === 'FINISHED') return duration === 'PENALTY_SHOOTOUT' ? 'PEN' : duration === 'EXTRA_TIME' ? 'AET' : 'FT';
  return STATUS[status] ?? 'NS';
}

export function roundOf(stage: string, matchday: number | null | undefined): string {
  if (stage === 'LEAGUE_STAGE') return `League Stage - ${matchday ?? 0}`;
  return STAGE_LABEL[stage] ?? stage.replaceAll('_', ' ').toLowerCase();
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class FootballDataClient implements ApiFootballSource {
  readonly idSpace = 'football-data' as const;
  private readonly token: string;
  private readonly competition: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly minIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private lastCallAt: number | undefined;

  constructor(options: FootballDataClientOptions) {
    this.token = options.token;
    this.competition = options.competition ?? DEFAULT_COMPETITION;
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  async getFixtures(params: { season: number }): Promise<FixtureItem[]> {
    const body = await this.get(`/v4/competitions/${this.competition}/matches`, { season: params.season }, matchesBody);
    return body.matches.flatMap((match): FixtureItem[] => {
      const { homeTeam: home, awayTeam: away } = match;
      // Knockout ties whose teams are not decided yet have no team to show.
      if (home.id === null || home.name === null || away.id === null || away.name === null) return [];
      return [
        {
          fixture: { id: negatedId(match.id), date: match.utcDate, status: { short: statusOf(match.status, match.score.duration) } },
          league: { round: roundOf(match.stage, match.matchday) },
          teams: {
            home: { id: negatedId(home.id), name: home.name },
            away: { id: negatedId(away.id), name: away.name },
          },
          goals: match.score.fullTime,
        },
      ];
    });
  }

  async getTeams(params: { season: number }): Promise<TeamItem[]> {
    const body = await this.get(`/v4/competitions/${this.competition}/teams`, { season: params.season }, teamsBody);
    return body.teams.map((team) => ({ team: { id: team.id, name: team.name } }));
  }

  async getSquad(teamId: number): Promise<SquadItem | undefined> {
    const body = await this.get(`/v4/teams/${teamId}`, {}, squadBody);
    return {
      team: { id: body.id, name: body.name },
      players: body.squad.map((member) => ({
        id: negatedId(member.id),
        name: member.name,
        position: (member.position && POSITION[member.position]) || null,
        photo: null,
        number: null,
      })),
    };
  }

  getFixturePlayers(): Promise<FixturePlayersItem[]> {
    return Promise.reject(new ApiFootballError('plan', 'football-data.org has no player statistics on its free plan'));
  }

  private async get<S extends z.ZodTypeAny>(path: string, params: Record<string, number>, schema: S): Promise<z.infer<S>> {
    await this.pace();
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));

    let response: Response;
    try {
      response = await this.fetchImpl(url, { headers: { 'X-Auth-Token': this.token, accept: 'application/json' } });
    } catch {
      throw new ApiFootballError('network', 'Could not reach football-data.org');
    }
    if (response.status === 429) throw new ApiFootballError('rate_limit', 'football-data.org rate limit reached');
    if (response.status === 401 || response.status === 403) {
      throw new ApiFootballError('auth', `football-data.org refused the token (HTTP ${response.status})`);
    }
    if (!response.ok) throw new ApiFootballError('http', `football-data.org answered HTTP ${response.status}`);

    const parsed = schema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw new ApiFootballError('invalid_response', 'football-data.org returned an unexpected response shape');
    return parsed.data;
  }

  private async pace(): Promise<void> {
    if (this.lastCallAt !== undefined) {
      const wait = this.minIntervalMs - (this.now() - this.lastCallAt);
      if (wait > 0) await this.sleep(wait);
    }
    this.lastCallAt = this.now();
  }
}
