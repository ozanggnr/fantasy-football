import type { FixtureItem, FixturePlayersItem, InjuryItem, SquadItem, TeamItem } from './schemas';
import { ApiFootballError, type ApiFootballSource, type InjurySource } from './client';

const DAY_MS = 86_400_000;
const RATE_LIMIT_PAUSE_MS = 60_000;

/** API-Football resets the daily counter at 00:00 UTC. */
const nextUtcMidnight = (now: number): number => (Math.floor(now / DAY_MS) + 1) * DAY_MS;

/**
 * Several API-Football keys used as one source. Each free key allows 100 requests a day, so three give 300.
 * Calls go to the first key that still has budget; a key that reports it is spent is skipped until it can
 * work again (next UTC midnight for the daily limit, a minute for the per-minute limit).
 */
export class ApiFootballPool implements ApiFootballSource, InjurySource {
  private readonly pausedUntil: number[];

  constructor(
    private readonly sources: ReadonlyArray<ApiFootballSource & InjurySource>,
    private readonly now: () => number = Date.now,
  ) {
    if (sources.length === 0) throw new Error('ApiFootballPool needs at least one key');
    this.pausedUntil = sources.map(() => 0);
  }

  getFixtures(params: { league: number; season: number }): Promise<FixtureItem[]> {
    return this.run((source) => source.getFixtures(params));
  }

  getTeams(params: { league: number; season: number }): Promise<TeamItem[]> {
    return this.run((source) => source.getTeams(params));
  }

  getSquad(teamId: number): Promise<SquadItem | undefined> {
    return this.run((source) => source.getSquad(teamId));
  }

  getFixturePlayers(fixtureApiId: number): Promise<FixturePlayersItem[]> {
    return this.run((source) => source.getFixturePlayers(fixtureApiId));
  }

  getInjuries(params: { league: number; season: number }): Promise<InjuryItem[]> {
    return this.run((source) => source.getInjuries(params));
  }

  private async run<T>(call: (source: ApiFootballSource & InjurySource) => Promise<T>): Promise<T> {
    let lastLimit: ApiFootballError | undefined;
    for (const [index, source] of this.sources.entries()) {
      if ((this.pausedUntil[index] ?? 0) > this.now()) continue;
      try {
        return await call(source);
      } catch (error: unknown) {
        if (!(error instanceof ApiFootballError) || !this.pause(index, error)) throw error;
        lastLimit = error;
      }
    }
    throw lastLimit ?? new ApiFootballError('budget', 'All API-Football keys are used up for now');
  }

  /** Remember that this key is out of requests. False when the error is not a limit at all. */
  private pause(index: number, error: ApiFootballError): boolean {
    const at = this.now();
    if (error.kind === 'daily_limit' || error.kind === 'budget') this.pausedUntil[index] = nextUtcMidnight(at);
    else if (error.kind === 'rate_limit') this.pausedUntil[index] = at + RATE_LIMIT_PAUSE_MS;
    else return false;
    return true;
  }
}
