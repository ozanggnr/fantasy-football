import { describe, expect, it, vi } from 'vitest';
import { ApiFootballError, type ApiErrorKind, type ApiFootballSource, type InjurySource } from './client';
import { ApiFootballPool } from './pool';

const params = { league: 2, season: 2026 };
const HOUR = 3_600_000;

type TestSource = ApiFootballSource & InjurySource & { calls: ReturnType<typeof vi.fn> };

/** A source whose every call answers with its name, or throws an ApiFootballError of `failWith`. */
function source(name: string, failWith?: ApiErrorKind): TestSource {
  const calls = vi.fn(async () => {
    if (failWith) throw new ApiFootballError(failWith, `${name} failed: ${failWith}`);
    return [{ name }] as never;
  });
  return { calls, getFixtures: calls, getTeams: calls, getSquad: calls, getFixturePlayers: calls, getInjuries: calls } as never;
}

describe('ApiFootballPool', () => {
  it('shares keys for injury lists too', async () => {
    const [a, b] = [source('a', 'daily_limit'), source('b')];

    expect(await new ApiFootballPool([a, b]).getInjuries(params)).toEqual([{ name: 'b' }]);
  });

  it('uses the first key while it has budget', async () => {
    const [a, b] = [source('a'), source('b')];
    const pool = new ApiFootballPool([a, b]);
    await pool.getFixtures(params);
    await pool.getTeams(params);
    expect(a.calls).toHaveBeenCalledTimes(2);
    expect(b.calls).not.toHaveBeenCalled();
  });

  it.each<ApiErrorKind>(['budget', 'daily_limit', 'rate_limit'])('moves to the next key when one reports %s', async (kind) => {
    const [a, b] = [source('a', kind), source('b')];
    const result = await new ApiFootballPool([a, b]).getFixtures(params);
    expect(result).toEqual([{ name: 'b' }]);
    expect(b.calls).toHaveBeenCalledTimes(1);
  });

  it('does not retry a spent key on every call', async () => {
    const [a, b] = [source('a', 'daily_limit'), source('b')];
    const pool = new ApiFootballPool([a, b]);
    await pool.getFixtures(params);
    await pool.getFixtures(params);
    expect(a.calls).toHaveBeenCalledTimes(1);
    expect(b.calls).toHaveBeenCalledTimes(2);
  });

  it('tries a spent key again after the daily reset at 00:00 UTC', async () => {
    let now = Date.UTC(2026, 11, 4, 20, 0);
    const a = source('a', 'daily_limit');
    const pool = new ApiFootballPool([a, source('b')], () => now);
    await pool.getFixtures(params);
    now += 3 * HOUR; // 23:00 the same day: still spent
    await pool.getFixtures(params);
    expect(a.calls).toHaveBeenCalledTimes(1);
    now += 2 * HOUR; // 01:00 next day: reset has happened
    await pool.getFixtures(params);
    expect(a.calls).toHaveBeenCalledTimes(2);
  });

  it('holds a rate-limited key back for only a minute', async () => {
    let now = Date.UTC(2026, 11, 4, 12, 0);
    const a = source('a', 'rate_limit');
    const pool = new ApiFootballPool([a, source('b')], () => now);
    await pool.getFixtures(params);
    now += 30_000;
    await pool.getFixtures(params);
    expect(a.calls).toHaveBeenCalledTimes(1);
    now += 31_000;
    await pool.getFixtures(params);
    expect(a.calls).toHaveBeenCalledTimes(2);
  });

  it('throws the last limit error when every key is used up', async () => {
    const pool = new ApiFootballPool([source('a', 'daily_limit'), source('b', 'budget')]);
    await expect(pool.getFixtures(params)).rejects.toMatchObject({ kind: 'budget' });
  });

  it('says so plainly when every key is already known to be spent', async () => {
    const pool = new ApiFootballPool([source('a', 'daily_limit')]);
    await expect(pool.getFixtures(params)).rejects.toMatchObject({ kind: 'daily_limit' });
    await expect(pool.getFixtures(params)).rejects.toMatchObject({ kind: 'budget', message: expect.stringMatching(/all .*keys/i) });
  });

  it('does not hide other errors behind a fallback key', async () => {
    const [a, b] = [source('a', 'invalid_response'), source('b')];
    await expect(new ApiFootballPool([a, b]).getFixtures(params)).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(b.calls).not.toHaveBeenCalled();
  });

  it('refuses to be built with no keys', () => {
    expect(() => new ApiFootballPool([])).toThrow(/at least one/i);
  });
});
