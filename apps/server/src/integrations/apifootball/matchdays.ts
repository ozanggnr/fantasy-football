export interface ScheduledFixture {
  apiId: number;
  round: string;
  kickoff: Date;
}

export interface MatchdayGroup {
  round: string;
  /** 1-based order by first kickoff across the whole season. */
  sortOrder: number;
  firstKickoff: Date;
  fixtureApiIds: number[];
}

export type MatchdayStatus = 'upcoming' | 'locked' | 'live' | 'finished';

/** Two fixtures of one round further apart than this are different legs, so different matchdays. */
const LEG_GAP_MS = 4 * 24 * 60 * 60 * 1000;

const FINAL_STATUSES: ReadonlySet<string> = new Set(['FT', 'AET', 'PEN']);
/** Final, plus fixtures that will never be played. Postponed (PST) is not settled: it will be replayed. */
const SETTLED_STATUSES: ReadonlySet<string> = new Set([...FINAL_STATUSES, 'CANC', 'ABD', 'AWD', 'WO']);

export const FINAL_STATUS_LIST: readonly string[] = [...FINAL_STATUSES];

export const isFinalStatus = (status: string): boolean => FINAL_STATUSES.has(status);
export const isSettledStatus = (status: string): boolean => SETTLED_STATUSES.has(status);

function splitByLeg(sortedByKickoff: ScheduledFixture[]): ScheduledFixture[][] {
  const legs: ScheduledFixture[][] = [];
  for (const fixture of sortedByKickoff) {
    const current = legs[legs.length - 1];
    const previous = current?.[current.length - 1];
    if (current && previous && fixture.kickoff.getTime() - previous.kickoff.getTime() <= LEG_GAP_MS) {
      current.push(fixture);
    } else {
      legs.push([fixture]);
    }
  }
  return legs;
}

/**
 * One matchday per round, except two-legged rounds, which become one matchday per leg
 * ("Round of 16 - leg 1"). Lineups lock at the first kickoff of each matchday.
 */
export function groupIntoMatchdays(fixtures: readonly ScheduledFixture[]): MatchdayGroup[] {
  const byRound = new Map<string, ScheduledFixture[]>();
  for (const fixture of fixtures) {
    byRound.set(fixture.round, [...(byRound.get(fixture.round) ?? []), fixture]);
  }

  const groups: Omit<MatchdayGroup, 'sortOrder'>[] = [];
  for (const [round, roundFixtures] of byRound) {
    const sorted = [...roundFixtures].sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime());
    const legs = splitByLeg(sorted);
    legs.forEach((leg, index) => {
      const first = leg[0];
      if (!first) return;
      groups.push({
        round: legs.length > 1 ? `${round} - leg ${index + 1}` : round,
        firstKickoff: first.kickoff,
        fixtureApiIds: leg.map((f) => f.apiId),
      });
    });
  }

  return groups
    .sort((a, b) => a.firstKickoff.getTime() - b.firstKickoff.getTime())
    .map((group, index) => ({ ...group, sortOrder: index + 1 }));
}

export interface MatchdayStatusInput {
  firstKickoff: Date;
  lockAt: Date;
  fixtureStatuses: readonly string[];
}

export function deriveMatchdayStatus(input: MatchdayStatusInput, now: Date): MatchdayStatus {
  if (input.fixtureStatuses.length > 0 && input.fixtureStatuses.every(isSettledStatus)) return 'finished';
  if (now < input.lockAt) return 'upcoming';
  if (now < input.firstKickoff) return 'locked';
  return 'live';
}
