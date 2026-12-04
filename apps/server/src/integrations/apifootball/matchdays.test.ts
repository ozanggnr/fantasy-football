import { describe, expect, it } from 'vitest';
import { deriveMatchdayStatus, groupIntoMatchdays, isFinalStatus, type ScheduledFixture } from './matchdays';

const at = (iso: string) => new Date(iso);
const fx = (apiId: number, round: string, iso: string): ScheduledFixture => ({ apiId, round, kickoff: at(iso) });

describe('groupIntoMatchdays', () => {
  it('groups fixtures with the same round label into one matchday', () => {
    const groups = groupIntoMatchdays([
      fx(1, 'League Stage - 1', '2026-09-15T19:00:00Z'),
      fx(2, 'League Stage - 1', '2026-09-16T19:00:00Z'),
      fx(3, 'League Stage - 1', '2026-09-15T16:45:00Z'),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.round).toBe('League Stage - 1');
    expect(groups[0]?.fixtureApiIds.sort()).toEqual([1, 2, 3]);
  });

  it('uses the earliest kickoff as firstKickoff', () => {
    const [group] = groupIntoMatchdays([
      fx(1, 'League Stage - 1', '2026-09-16T19:00:00Z'),
      fx(2, 'League Stage - 1', '2026-09-15T16:45:00Z'),
    ]);
    expect(group?.firstKickoff.toISOString()).toBe('2026-09-15T16:45:00.000Z');
  });

  it('orders matchdays by first kickoff and numbers sortOrder from 1', () => {
    const groups = groupIntoMatchdays([
      fx(3, 'League Stage - 2', '2026-09-30T19:00:00Z'),
      fx(1, 'League Stage - 1', '2026-09-15T19:00:00Z'),
    ]);
    expect(groups.map((g) => [g.round, g.sortOrder])).toEqual([
      ['League Stage - 1', 1],
      ['League Stage - 2', 2],
    ]);
  });

  it('splits a two-legged round into separate matchdays when legs are more than 4 days apart', () => {
    const groups = groupIntoMatchdays([
      fx(1, 'Round of 16', '2027-02-17T20:00:00Z'),
      fx(2, 'Round of 16', '2027-02-18T20:00:00Z'),
      fx(3, 'Round of 16', '2027-03-10T20:00:00Z'),
      fx(4, 'Round of 16', '2027-03-11T20:00:00Z'),
    ]);
    expect(groups.map((g) => g.round)).toEqual(['Round of 16 - leg 1', 'Round of 16 - leg 2']);
    expect(groups.map((g) => g.fixtureApiIds.sort())).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('keeps the plain round label when a round has a single leg', () => {
    const groups = groupIntoMatchdays([fx(1, 'Final', '2027-05-30T19:00:00Z')]);
    expect(groups[0]?.round).toBe('Final');
  });

  it('returns nothing for no fixtures', () => {
    expect(groupIntoMatchdays([])).toEqual([]);
  });
});

describe('isFinalStatus', () => {
  it.each(['FT', 'AET', 'PEN'])('%s is final', (s) => expect(isFinalStatus(s)).toBe(true));
  it.each(['NS', '1H', 'HT', '2H', 'ET', 'LIVE', 'PST'])('%s is not final', (s) => expect(isFinalStatus(s)).toBe(false));
});

describe('deriveMatchdayStatus', () => {
  const firstKickoff = at('2026-09-15T16:45:00Z');
  const lockAt = at('2026-09-15T16:45:00Z');
  const base = { firstKickoff, lockAt };

  it('is upcoming before the lock', () => {
    expect(deriveMatchdayStatus({ ...base, fixtureStatuses: ['NS', 'NS'] }, at('2026-09-15T10:00:00Z'))).toBe('upcoming');
  });

  it('is locked between lock and first kickoff when they differ', () => {
    const early = { firstKickoff, lockAt: at('2026-09-15T16:15:00Z') };
    expect(deriveMatchdayStatus({ ...early, fixtureStatuses: ['NS'] }, at('2026-09-15T16:30:00Z'))).toBe('locked');
  });

  it('is live once kickoff has passed and some fixture is not final', () => {
    expect(deriveMatchdayStatus({ ...base, fixtureStatuses: ['FT', '2H'] }, at('2026-09-15T20:00:00Z'))).toBe('live');
  });

  it('is finished when every fixture is final', () => {
    expect(deriveMatchdayStatus({ ...base, fixtureStatuses: ['FT', 'AET'] }, at('2026-09-16T23:00:00Z'))).toBe('finished');
  });

  it('treats cancelled fixtures as settled so the matchday can finish', () => {
    expect(deriveMatchdayStatus({ ...base, fixtureStatuses: ['FT', 'CANC'] }, at('2026-09-16T23:00:00Z'))).toBe('finished');
  });
});
