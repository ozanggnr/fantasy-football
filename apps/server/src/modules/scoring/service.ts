import { and, asc, count, eq, inArray, max, min, notExists, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { fixtures, matchdayScores, matchdays, playerStats } from '../../db/schema';
import { FINAL_STATUS_LIST } from '../../integrations/apifootball/matchdays';
import { listSeasonMembers } from '../leagues/membership';
import { freezeLineups } from '../lineup/freeze';
import { findConfirmedLineup, type LineupView } from '../lineup/service';
import { scoreLineup, type LineupScore, type ScoringPlayer, type StatLine } from './engine';

type Reader = Pick<Db, 'select'>;
type MatchdayRow = typeof matchdays.$inferSelect;

/** What `matchday_scores.breakdown` holds: the lineup that played and how each player scored. */
export interface ScoreBreakdown extends LineupScore {
  noLineup: boolean;
  formation: string | null;
}

const NO_LINEUP: ScoreBreakdown = {
  noLineup: true,
  formation: null,
  total: 0,
  players: [],
  substitutions: [],
  captainId: null,
};

function statsByPlayer(db: Reader, matchdayId: number): Map<number, StatLine[]> {
  const rows = db
    .select({ line: playerStats })
    .from(playerStats)
    .innerJoin(fixtures, eq(fixtures.id, playerStats.fixtureId))
    .where(eq(fixtures.matchdayId, matchdayId))
    .all();
  const byPlayer = new Map<number, StatLine[]>();
  for (const { line } of rows) byPlayer.set(line.playerId, [...(byPlayer.get(line.playerId) ?? []), line]);
  return byPlayer;
}

function breakdownFor(lineup: LineupView, stats: ReadonlyMap<number, StatLine[]>): ScoreBreakdown {
  const toScoring = (p: LineupView['starters'][number]): ScoringPlayer => ({
    id: p.id,
    name: p.name,
    position: p.position,
    stats: stats.get(p.id) ?? [],
  });
  const score = scoreLineup({
    starters: lineup.starters.map(toScoring),
    bench: lineup.bench.map(toScoring),
    captainId: lineup.captainId,
    viceId: lineup.viceId,
  });
  return { noLineup: false, formation: lineup.formation, ...score };
}

/**
 * Score one matchday for every manager of its season and store the result, replacing any earlier one.
 * Lineups are frozen first (idempotent) and read as stored, so trades made since do not change the result.
 * A manager with no confirmed lineup scores 0. Returns how many managers were scored.
 */
export function scoreMatchday(db: Db, matchdayId: number, now: Date): number {
  freezeLineups(db, matchdayId, now);
  return db.transaction(
    (tx) => {
      const matchday = tx.select().from(matchdays).where(eq(matchdays.id, matchdayId)).get();
      if (!matchday) return 0;

      const stats = statsByPlayer(tx, matchdayId);
      const members = listSeasonMembers(tx, matchday.season);
      for (const { leagueId, userId } of members) {
        const lineup = findConfirmedLineup(tx, leagueId, userId, matchdayId);
        const breakdown = lineup ? breakdownFor(lineup, stats) : NO_LINEUP;
        const fields = { points: breakdown.total, breakdown, computedAt: now };
        tx.insert(matchdayScores)
          .values({ leagueId, userId, matchdayId, ...fields })
          .onConflictDoUpdate({ target: [matchdayScores.leagueId, matchdayScores.userId, matchdayScores.matchdayId], set: fields })
          .run();
      }
      return members.length;
    },
    { behavior: 'immediate' },
  );
}

/** Finished, and every played fixture has its stats. Scoring earlier would treat missing stats as "did not play". */
export function isReadyToScore(db: Reader, matchdayId: number): boolean {
  const matchday = db.select({ status: matchdays.status }).from(matchdays).where(eq(matchdays.id, matchdayId)).get();
  if (matchday?.status !== 'finished') return false;
  const waiting = db
    .select({ id: fixtures.id })
    .from(fixtures)
    .where(
      and(
        eq(fixtures.matchdayId, matchdayId),
        inArray(fixtures.status, [...FINAL_STATUS_LIST]),
        notExists(db.select({ one: sql`1` }).from(playerStats).where(eq(playerStats.fixtureId, fixtures.id))),
      ),
    )
    .get();
  return waiting === undefined;
}

/** Some manager has no stored score yet, or stats changed after the oldest stored one was computed. */
function needsScoring(db: Reader, matchday: MatchdayRow): boolean {
  const members = listSeasonMembers(db, matchday.season).length;
  const stored = db
    .select({ rows: count(), oldest: min(matchdayScores.computedAt) })
    .from(matchdayScores)
    .where(eq(matchdayScores.matchdayId, matchday.id))
    .get();
  if (!stored || stored.rows < members) return true;

  const latest = db
    .select({ at: max(playerStats.updatedAt) })
    .from(playerStats)
    .innerJoin(fixtures, eq(fixtures.id, playerStats.fixtureId))
    .where(eq(fixtures.matchdayId, matchday.id))
    .get();
  return latest?.at != null && stored.oldest != null && latest.at.getTime() > stored.oldest.getTime();
}

/** Score every finished matchday that is ready and out of date, oldest first. Returns the ids it scored. */
export function scoreFinishedMatchdays(db: Db, now: Date): number[] {
  const finished = db.select().from(matchdays).where(eq(matchdays.status, 'finished')).orderBy(asc(matchdays.sortOrder)).all();
  const scored: number[] = [];
  for (const matchday of finished) {
    if (!isReadyToScore(db, matchday.id) || !needsScoring(db, matchday)) continue;
    scoreMatchday(db, matchday.id, now);
    scored.push(matchday.id);
  }
  return scored;
}

/** Score one matchday right away if it is ready. Used after an admin changes stats. */
export function scoreIfReady(db: Db, matchdayId: number, now: Date): boolean {
  if (!isReadyToScore(db, matchdayId)) return false;
  scoreMatchday(db, matchdayId, now);
  return true;
}
