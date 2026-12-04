import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { leagueMembers, matchdayScores, matchdays } from '../../db/schema';
import type { ScoreBreakdown } from '../scoring/service';

type Reader = Pick<Db, 'select'>;

export interface StandingRow {
  rank: number;
  userId: number;
  teamName: string;
  total: number;
  matchdaysScored: number;
  /** Points in the latest scored matchday, or null if this manager has no score there. */
  lastMatchdayPoints: number | null;
}

export interface Standings {
  standings: StandingRow[];
  scoredMatchdays: Array<{ id: number; round: string }>;
}

export interface MatchdayTableRow {
  rank: number;
  userId: number;
  teamName: string;
  points: number;
  breakdown: ScoreBreakdown;
}

export interface MatchdayTable {
  matchday: { id: number; round: string; status: string };
  table: MatchdayTableRow[];
}

/** Competition ranking: equal values share a rank and the next rank skips (1, 1, 3). Input must be sorted best first. */
function withRanks<T>(sorted: readonly T[], value: (row: T) => number): Array<T & { rank: number }> {
  let rank = 0;
  let previous: number | undefined;
  return sorted.map((row, index) => {
    if (value(row) !== previous) {
      rank = index + 1;
      previous = value(row);
    }
    return { ...row, rank };
  });
}

const byScoreThenName = <T extends { teamName: string }>(score: (row: T) => number) => (x: T, y: T): number =>
  score(y) - score(x) || x.teamName.localeCompare(y.teamName);

/** Season table for a league: every manager, total over all scored matchdays. */
export function getStandings(db: Reader, leagueId: number): Standings {
  const members = db
    .select({ userId: leagueMembers.userId, teamName: leagueMembers.teamName })
    .from(leagueMembers)
    .where(eq(leagueMembers.leagueId, leagueId))
    .all();
  const scores = db
    .select({
      userId: matchdayScores.userId,
      matchdayId: matchdayScores.matchdayId,
      points: matchdayScores.points,
      sortOrder: matchdays.sortOrder,
      round: matchdays.round,
    })
    .from(matchdayScores)
    .innerJoin(matchdays, eq(matchdays.id, matchdayScores.matchdayId))
    .where(eq(matchdayScores.leagueId, leagueId))
    .all();

  const scoredMatchdays = [...new Map(scores.map((s) => [s.matchdayId, s])).values()]
    .sort((x, y) => x.sortOrder - y.sortOrder)
    .map((s) => ({ id: s.matchdayId, round: s.round }));
  const latestId = scoredMatchdays.at(-1)?.id;

  const rows = members.map((member) => {
    const mine = scores.filter((s) => s.userId === member.userId);
    return {
      userId: member.userId,
      teamName: member.teamName,
      total: mine.reduce((sum, s) => sum + s.points, 0),
      matchdaysScored: mine.length,
      lastMatchdayPoints: mine.find((s) => s.matchdayId === latestId)?.points ?? null,
    };
  });
  return { standings: withRanks(rows.sort(byScoreThenName((r) => r.total)), (r) => r.total), scoredMatchdays };
}

/** One matchday's table with every manager's breakdown, or null when it has no scores in this league. */
export function getMatchdayTable(db: Reader, leagueId: number, matchdayId: number): MatchdayTable | null {
  const matchday = db
    .select({ id: matchdays.id, round: matchdays.round, status: matchdays.status })
    .from(matchdays)
    .where(eq(matchdays.id, matchdayId))
    .get();
  const rows = db
    .select({
      userId: matchdayScores.userId,
      teamName: leagueMembers.teamName,
      points: matchdayScores.points,
      breakdown: matchdayScores.breakdown,
    })
    .from(matchdayScores)
    .innerJoin(
      leagueMembers,
      and(eq(leagueMembers.leagueId, matchdayScores.leagueId), eq(leagueMembers.userId, matchdayScores.userId)),
    )
    .where(and(eq(matchdayScores.leagueId, leagueId), eq(matchdayScores.matchdayId, matchdayId)))
    .all();
  if (!matchday || rows.length === 0) return null;

  const typed = rows.map((row) => ({ ...row, breakdown: row.breakdown as ScoreBreakdown }));
  return { matchday, table: withRanks(typed.sort(byScoreThenName((r) => r.points)), (r) => r.points) };
}
