import { and, eq, inArray } from 'drizzle-orm';
import { lineupPlayers, lineups } from '../../db/schema';
import type { Tx } from '../../lib/tx';
import { currentMatchday } from '../matchdays/current';
import { findLineup, latestConfirmedBefore } from './service';

type LineupRow = typeof lineups.$inferSelect;

export interface SwapScope {
  leagueId: number;
  userId: number;
  season: string;
}

/**
 * Keep a manager's lineup valid after players leave the squad (transfer or trade).
 * Each departed player's slot goes to his replacement (same position, so the formation still fits).
 * Only the current matchday is touched: if the manager has no lineup for it yet, the one that would
 * carry over is copied forward and adjusted, so finished matchdays keep their original lineup.
 * A departed player with no replacement drops the current lineup; the carried one is then ignored
 * because the manager no longer owns all its players.
 */
export function swapPlayersInLineups(
  tx: Tx,
  scope: SwapScope,
  replacements: ReadonlyMap<number, number>,
  departed: readonly number[],
  now: Date,
): void {
  const matchday = currentMatchday(tx, scope.season);
  if (!matchday || departed.length === 0) return;

  const own = findLineup(tx, scope.leagueId, scope.userId, matchday.id);
  const source = own ?? latestConfirmedBefore(tx, scope.leagueId, scope.userId, matchday.sortOrder)?.lineup;
  if (!source) return;

  const affected = tx
    .select({ playerId: lineupPlayers.playerId })
    .from(lineupPlayers)
    .where(and(eq(lineupPlayers.lineupId, source.id), inArray(lineupPlayers.playerId, [...departed])))
    .all();
  if (affected.length === 0) return;

  if (affected.some((row) => !replacements.has(row.playerId))) {
    if (own) tx.delete(lineups).where(eq(lineups.id, own.id)).run();
    return;
  }

  const target = own ?? copyLineup(tx, source, matchday.id, now);
  for (const { playerId } of affected) {
    tx.update(lineupPlayers)
      .set({ playerId: replacements.get(playerId) as number })
      .where(and(eq(lineupPlayers.lineupId, target.id), eq(lineupPlayers.playerId, playerId)))
      .run();
  }
  tx.update(lineups)
    .set({
      captainPlayerId: replacements.get(target.captainPlayerId) ?? target.captainPlayerId,
      vicePlayerId: replacements.get(target.vicePlayerId) ?? target.vicePlayerId,
      updatedAt: now,
    })
    .where(eq(lineups.id, target.id))
    .run();
}

/** Copy a lineup (and its players) onto another matchday, keeping its confirmed state. */
export function copyLineup(tx: Tx, source: LineupRow, matchdayId: number, now: Date): LineupRow {
  const copy = tx
    .insert(lineups)
    .values({
      leagueId: source.leagueId,
      userId: source.userId,
      matchdayId,
      formation: source.formation,
      captainPlayerId: source.captainPlayerId,
      vicePlayerId: source.vicePlayerId,
      confirmedAt: source.confirmedAt,
      updatedAt: now,
    })
    .returning()
    .get();
  const rows = tx.select().from(lineupPlayers).where(eq(lineupPlayers.lineupId, source.id)).all();
  tx.insert(lineupPlayers)
    .values(rows.map((row) => ({ ...row, lineupId: copy.id })))
    .run();
  return copy;
}
