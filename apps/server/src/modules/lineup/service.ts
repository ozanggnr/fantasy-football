import { and, asc, count, desc, eq, isNotNull, lt } from 'drizzle-orm';
import type { Position, SaveLineupInput } from '@ffp/shared';
import type { Db } from '../../db/client';
import { leagueMembers, lineupPlayers, lineups, matchdays, players, squadPlayers } from '../../db/schema';
import { conflict } from '../../lib/errors';
import type { Tx } from '../../lib/tx';
import type { MemberContext } from '../leagues/membership';
import { currentMatchday, isLocked, type Matchday } from '../matchdays/current';
import { getSquad, playerColumns, type SquadPlayerView } from '../squad/service';
import { validateLineup } from './rules';

type Reader = Pick<Db, 'select'>;
type LineupRow = typeof lineups.$inferSelect;

export interface LineupView {
  formation: string;
  /** Pitch-slot order: GK first, then each formation row back to front. */
  starters: SquadPlayerView[];
  /** Auto-sub priority order. */
  bench: SquadPlayerView[];
  captainId: number;
  viceId: number;
  /** Null = draft. Only confirmed lineups score. */
  confirmedAt: Date | null;
}

export interface LineupState {
  matchday: { id: number; round: string; lockAt: Date; locked: boolean } | null;
  /** saved = a lineup exists for this matchday; carried = last confirmed one, used if nothing is confirmed in time. */
  source: 'saved' | 'carried' | 'none';
  carriedFrom: { id: number; round: string } | null;
  lineup: LineupView | null;
}

export function findLineup(db: Reader, leagueId: number, userId: number, matchdayId: number): LineupRow | undefined {
  return db
    .select()
    .from(lineups)
    .where(and(eq(lineups.leagueId, leagueId), eq(lineups.userId, userId), eq(lineups.matchdayId, matchdayId)))
    .get();
}

/** Latest confirmed lineup from a matchday before `sortOrder`, with that matchday's label. */
export function latestConfirmedBefore(
  db: Reader,
  leagueId: number,
  userId: number,
  sortOrder: number,
): { lineup: LineupRow; matchday: Pick<Matchday, 'id' | 'round'> } | undefined {
  const row = db
    .select({ lineup: lineups, matchdayId: matchdays.id, round: matchdays.round })
    .from(lineups)
    .innerJoin(matchdays, eq(matchdays.id, lineups.matchdayId))
    .where(
      and(
        eq(lineups.leagueId, leagueId),
        eq(lineups.userId, userId),
        isNotNull(lineups.confirmedAt),
        lt(matchdays.sortOrder, sortOrder),
      ),
    )
    .orderBy(desc(matchdays.sortOrder))
    .limit(1)
    .get();
  return row ? { lineup: row.lineup, matchday: { id: row.matchdayId, round: row.round } } : undefined;
}

/** False when the lineup names a player the manager no longer owns (a trade or transfer moved him). */
export function stillOwned(db: Reader, row: LineupRow): boolean {
  const total = db.select({ n: count() }).from(lineupPlayers).where(eq(lineupPlayers.lineupId, row.id)).get()?.n ?? 0;
  const owned =
    db
      .select({ n: count() })
      .from(lineupPlayers)
      .innerJoin(
        squadPlayers,
        and(
          eq(squadPlayers.playerId, lineupPlayers.playerId),
          eq(squadPlayers.leagueId, row.leagueId),
          eq(squadPlayers.userId, row.userId),
        ),
      )
      .where(eq(lineupPlayers.lineupId, row.id))
      .get()?.n ?? 0;
  return total === owned;
}

function toView(db: Reader, row: LineupRow): LineupView {
  const rows = db
    .select({ ...playerColumns, role: lineupPlayers.role })
    .from(lineupPlayers)
    .innerJoin(players, eq(players.id, lineupPlayers.playerId))
    .where(eq(lineupPlayers.lineupId, row.id))
    .orderBy(asc(lineupPlayers.slot))
    .all();
  const strip = ({ role: _role, ...player }: (typeof rows)[number]): SquadPlayerView => player;
  return {
    formation: row.formation,
    starters: rows.filter((r) => r.role === 'starter').map(strip),
    bench: rows.filter((r) => r.role === 'bench').map(strip),
    captainId: row.captainPlayerId,
    viceId: row.vicePlayerId,
    confirmedAt: row.confirmedAt,
  };
}

/** What My Club shows: this matchday's lineup (draft or confirmed), else the one that will carry over. */
export function getLineupState(db: Reader, member: MemberContext, now: Date): LineupState {
  const matchday = currentMatchday(db, member.season);
  if (!matchday) return { matchday: null, source: 'none', carriedFrom: null, lineup: null };

  const ref = { id: matchday.id, round: matchday.round, lockAt: matchday.lockAt, locked: isLocked(matchday, now) };
  const saved = findLineup(db, member.leagueId, member.userId, matchday.id);
  if (saved) return { matchday: ref, source: 'saved', carriedFrom: null, lineup: toView(db, saved) };

  const carried = latestConfirmedBefore(db, member.leagueId, member.userId, matchday.sortOrder);
  if (carried && stillOwned(db, carried.lineup)) {
    return { matchday: ref, source: 'carried', carriedFrom: carried.matchday, lineup: toView(db, carried.lineup) };
  }
  return { matchday: ref, source: 'none', carriedFrom: null, lineup: null };
}

/**
 * The confirmed lineup stored for a matchday, whatever the manager owns today. Scoring reads this:
 * once a matchday has locked its lineup is history and later trades must not change it.
 */
export function findConfirmedLineup(db: Reader, leagueId: number, userId: number, matchdayId: number): LineupView | null {
  const row = findLineup(db, leagueId, userId, matchdayId);
  return row?.confirmedAt ? toView(db, row) : null;
}

/**
 * The lineup that would play for a matchday given what the manager owns now: the confirmed one, else the
 * last confirmed from an earlier matchday. Drafts never play. Scoring does not use this: it reads the
 * lineups frozen at lock (`freezeLineups`, `findConfirmedLineup`) so later trades cannot rewrite history.
 */
export function resolveLineup(
  db: Reader,
  leagueId: number,
  userId: number,
  matchdayId: number,
): { lineup: LineupView; sourceMatchdayId: number } | null {
  const target = db.select().from(matchdays).where(eq(matchdays.id, matchdayId)).get();
  if (!target) return null;

  const own = findLineup(db, leagueId, userId, matchdayId);
  if (own?.confirmedAt && stillOwned(db, own)) return { lineup: toView(db, own), sourceMatchdayId: matchdayId };

  const carried = latestConfirmedBefore(db, leagueId, userId, target.sortOrder);
  return carried && stillOwned(db, carried.lineup)
    ? { lineup: toView(db, carried.lineup), sourceMatchdayId: carried.matchday.id }
    : null;
}

/**
 * Save (and optionally confirm) the lineup for the current matchday. The lock check, validation
 * and writes share one IMMEDIATE transaction, so a save cannot slip in after lockAt.
 */
export function saveLineup(db: Db, member: MemberContext, input: SaveLineupInput, now: Date): LineupState {
  return db.transaction(
    (tx) => {
      const matchday = currentMatchday(tx, member.season);
      if (!matchday) throw conflict('no_matchday', 'No matchday is scheduled yet');
      if (isLocked(matchday, now)) throw conflict('matchday_locked', 'The matchday is locked. Your last confirmed lineup stays');

      const squad = new Map<number, Position>(getSquad(tx, member.leagueId, member.userId).map((p) => [p.id, p.position]));
      const problem = validateLineup(input, squad);
      if (problem) throw conflict(problem.code, problem.message);

      const lineupId = upsertLineupRow(tx, member, matchday.id, input, now);
      replaceLineupPlayers(tx, lineupId, input);
      tx.update(leagueMembers)
        .set({ formation: input.formation })
        .where(and(eq(leagueMembers.leagueId, member.leagueId), eq(leagueMembers.userId, member.userId)))
        .run();
      return getLineupState(tx, member, now);
    },
    { behavior: 'immediate' },
  );
}

function upsertLineupRow(tx: Tx, member: MemberContext, matchdayId: number, input: SaveLineupInput, now: Date): number {
  const fields = {
    formation: input.formation,
    captainPlayerId: input.captainId,
    vicePlayerId: input.viceId,
    confirmedAt: input.confirm ? now : null,
    updatedAt: now,
  };
  const existing = findLineup(tx, member.leagueId, member.userId, matchdayId);
  if (existing) {
    tx.update(lineups).set(fields).where(eq(lineups.id, existing.id)).run();
    return existing.id;
  }
  return tx
    .insert(lineups)
    .values({ leagueId: member.leagueId, userId: member.userId, matchdayId, ...fields })
    .returning({ id: lineups.id })
    .get().id;
}

function replaceLineupPlayers(tx: Tx, lineupId: number, input: SaveLineupInput): void {
  tx.delete(lineupPlayers).where(eq(lineupPlayers.lineupId, lineupId)).run();
  const rows = [
    ...input.starters.map((playerId, slot) => ({ lineupId, playerId, role: 'starter' as const, slot })),
    ...input.bench.map((playerId, index) => ({ lineupId, playerId, role: 'bench' as const, slot: index + 1 })),
  ];
  tx.insert(lineupPlayers).values(rows).run();
}
