import type { z } from 'zod';
import {
  envelopeOf,
  fixtureItemSchema,
  fixturePlayersItemSchema,
  injuryItemSchema,
  squadItemSchema,
  teamItemSchema,
  type FixtureItem,
  type FixturePlayersItem,
  type InjuryItem,
  type SquadItem,
  type TeamItem,
} from './schemas';

export type ApiErrorKind =
  | 'auth'
  | 'plan'
  | 'daily_limit'
  | 'rate_limit'
  | 'budget'
  | 'http'
  | 'invalid_request'
  | 'invalid_response'
  | 'network';

export class ApiFootballError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'ApiFootballError';
  }
}

/** What the sync services need. Tests stub this instead of faking HTTP. */
export interface ApiFootballSource {
  /** Set by sources whose ids are stored negated (football-data.org). API-Football leaves it unset. */
  readonly idSpace?: 'football-data';
  getFixtures(params: { league: number; season: number }): Promise<FixtureItem[]>;
  getTeams(params: { league: number; season: number }): Promise<TeamItem[]>;
  getSquad(teamId: number): Promise<SquadItem | undefined>;
  getFixturePlayers(fixtureApiId: number): Promise<FixturePlayersItem[]>;
}

/** Who is injured or doubtful for upcoming fixtures. A separate source: only API-Football has it. */
export interface InjurySource {
  getInjuries(params: { league: number; season: number }): Promise<InjuryItem[]>;
}

export interface ApiFootballClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Stop calling once this many daily requests (per the API's own counter) remain. */
  reserve?: number;
  /** Minimum gap between calls. Free plan allows 10/minute, so default is 6.5 s. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const DEFAULT_BASE_URL = 'https://v3.football.api-sports.io';
const DEFAULT_RESERVE = 3;
const DEFAULT_MIN_INTERVAL_MS = 6_500;
const REMAINING_HEADER = 'x-ratelimit-requests-remaining';

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Map the API's `errors` object keys to a kind the callers can act on. */
function classifyErrors(errors: Record<string, unknown>): { kind: ApiErrorKind; message: string } {
  const message = Object.values(errors).map(String).join('; ');
  if ('token' in errors) return { kind: 'auth', message };
  if ('plan' in errors) return { kind: 'plan', message };
  if ('requests' in errors) return { kind: 'daily_limit', message };
  if ('rateLimit' in errors) return { kind: 'rate_limit', message };
  return { kind: 'invalid_request', message };
}

export class ApiFootballClient implements ApiFootballSource, InjurySource {
  /** Last value of the API's daily-remaining counter; undefined until the first response. */
  requestsRemaining: number | undefined;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly reserve: number;
  private readonly minIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private lastCallAt: number | undefined;

  constructor(options: ApiFootballClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.reserve = options.reserve ?? DEFAULT_RESERVE;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  getFixtures(params: { league: number; season: number }): Promise<FixtureItem[]> {
    return this.request('/fixtures', params, fixtureItemSchema);
  }

  getTeams(params: { league: number; season: number }): Promise<TeamItem[]> {
    return this.request('/teams', params, teamItemSchema);
  }

  async getSquad(teamId: number): Promise<SquadItem | undefined> {
    const items = await this.request('/players/squads', { team: teamId }, squadItemSchema);
    return items[0];
  }

  getFixturePlayers(fixtureApiId: number): Promise<FixturePlayersItem[]> {
    return this.request('/fixtures/players', { fixture: fixtureApiId }, fixturePlayersItemSchema);
  }

  getInjuries(params: { league: number; season: number }): Promise<InjuryItem[]> {
    return this.request('/injuries', params, injuryItemSchema);
  }

  private async request<S extends z.ZodTypeAny>(
    path: string,
    params: Record<string, number>,
    itemSchema: S,
  ): Promise<z.infer<S>[]> {
    this.assertBudget();
    await this.pace();

    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));

    let response: Response;
    try {
      response = await this.fetchImpl(url, { headers: { 'x-apisports-key': this.apiKey, accept: 'application/json' } });
    } catch {
      throw new ApiFootballError('network', 'Could not reach API-Football');
    }

    this.recordRemaining(response);
    if (!response.ok) throw new ApiFootballError('http', `API-Football answered HTTP ${response.status}`);

    const body: unknown = await response.json().catch(() => undefined);
    return this.parseBody(body, itemSchema);
  }

  private parseBody<S extends z.ZodTypeAny>(body: unknown, itemSchema: S): z.infer<S>[] {
    const parsed = envelopeOf(itemSchema).safeParse(body);
    if (!parsed.success) {
      const errors = (body as { errors?: unknown } | undefined)?.errors;
      if (errors && !Array.isArray(errors) && typeof errors === 'object' && Object.keys(errors).length > 0) {
        const { kind, message } = classifyErrors(errors as Record<string, unknown>);
        throw new ApiFootballError(kind, message);
      }
      throw new ApiFootballError('invalid_response', 'API-Football returned an unexpected response shape');
    }
    const { errors, response } = parsed.data;
    if (!Array.isArray(errors) && Object.keys(errors).length > 0) {
      const { kind, message } = classifyErrors(errors);
      if (kind === 'daily_limit') this.requestsRemaining = 0;
      throw new ApiFootballError(kind, message);
    }
    return response;
  }

  private assertBudget(): void {
    if (this.requestsRemaining !== undefined && this.requestsRemaining <= this.reserve) {
      throw new ApiFootballError('budget', `Only ${this.requestsRemaining} API-Football requests left today; holding the rest in reserve`);
    }
  }

  private async pace(): Promise<void> {
    if (this.lastCallAt !== undefined) {
      const wait = this.minIntervalMs - (this.now() - this.lastCallAt);
      if (wait > 0) await this.sleep(wait);
    }
    this.lastCallAt = this.now();
  }

  private recordRemaining(response: Response): void {
    const header = response.headers.get(REMAINING_HEADER);
    const remaining = header === null ? Number.NaN : Number(header);
    if (Number.isFinite(remaining)) this.requestsRemaining = remaining;
  }
}
