import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { FREE_AGENT_TRANSFERS_PER_MATCHDAY, type TransferInput } from '@ffp/shared';
import type { Db } from '../../db/client';
import { players, squadPlayers, transfers } from '../../db/schema';
import { conflict, notFound } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/sqlite-errors';
import type { Tx } from '../../lib/tx';
import { swapPlayersInLineups } from '../lineup/adjust';
import type { MemberContext } from '../leagues/membership';
import { currentMatchday, isLocked } from '../matchdays/current';
import { assertWithinLimits } from '../squad/limits';
import { getSquad, playerColumns, type SquadPlayerView } from '../squad/service';
import { markOffersStale } from '../trades/stale';

type Reader = Pick<Db, 'select'>;

export interface Allowance {
  limit: number;
  used: number;
  remaining: number;
}

export interface TransferInfo {
  matchday: { id: number; round: string; lockAt: Date; locked: boolean } | null;
  allowance: Allowance;
  transfers: Array<{ id: number; out: SquadPlayerView | null; in: SquadPlayerView | null; createdAt: Date }>;
}

function allowanceFor(db: Reader, member: MemberContext, matchdayId: number): Allowance {
  const used =
    db
      .select({ n: count() })
      .from(transfers)
      .where(
        and(
          eq(transfers.leagueId, member.leagueId),
          eq(transfers.userId, member.userId),
          eq(transfers.matchdayId, matchdayId),
        ),
      )
      .get()?.n ?? 0;
  const limit = FREE_AGENT_TRANSFERS_PER_MATCHDAY;
  return { limit, used, remaining: Math.max(0, limit - used) };
}

/** This matchday's transfers for the caller and how many swaps are left. */
export function getTransferInfo(db: Reader, member: MemberContext, now: Date): TransferInfo {
  const matchday = currentMatchday(db, member.season);
  if (!matchday) {
    return {
      matchday: null,
      allowance: { limit: FREE_AGENT_TRANSFERS_PER_MATCHDAY, used: 0, remaining: FREE_AGENT_TRANSFERS_PER_MATCHDAY },
      transfers: [],
    };
  }

  const rows = db
    .select()
    .from(transfers)
    .where(
      and(
        eq(transfers.leagueId, member.leagueId),
        eq(transfers.userId, member.userId),
        eq(transfers.matchdayId, matchday.id),
      ),
    )
    .orderBy(asc(transfers.id))
    .all();
  const ids = [...new Set(rows.flatMap((r) => [r.outPlayerId, r.inPlayerId]))];
  const views = new Map<number, SquadPlayerView>(
    (ids.length === 0 ? [] : db.select(playerColumns).from(players).where(inArray(players.id, ids)).all()).map((p) => [p.id, p]),
  );

  return {
    matchday: { id: matchday.id, round: matchday.round, lockAt: matchday.lockAt, locked: isLocked(matchday, now) },
    allowance: allowanceFor(db, member, matchday.id),
    transfers: rows.map((r) => ({
      id: r.id,
      out: views.get(r.outPlayerId) ?? null,
      in: views.get(r.inPlayerId) ?? null,
      createdAt: r.createdAt,
    })),
  };
}

/**
 * Swap one of your players for a free agent of the same position. Lock, limit, ownership and the
 * writes share one IMMEDIATE transaction, so two managers cannot both take the same free agent.
 */
export function makeTransfer(
  db: Db,
  member: MemberContext,
  input: TransferInput,
  now: Date,
): { squad: SquadPlayerView[]; allowance: Allowance } {
  return db.transaction(
    (tx) => {
      const matchday = currentMatchday(tx, member.season);
      if (!matchday) throw conflict('no_matchday', 'No matchday is scheduled yet');
      if (isLocked(matchday, now)) throw conflict('matchday_locked', 'The matchday is locked. Transfers reopen after the last match');

      const allowance = allowanceFor(tx, member, matchday.id);
      if (allowance.remaining === 0) {
        throw conflict('transfer_limit', `You used all ${allowance.limit} free-agent transfers for this matchday`);
      }

      assertSwappable(tx, member, input);
      applySwap(tx, member, matchday.id, input);
      swapPlayersInLineups(tx, member, new Map([[input.outPlayerId, input.inPlayerId]]), [input.outPlayerId], now);
      markOffersStale(tx, member.leagueId, [input.outPlayerId], now);

      return { squad: getSquad(tx, member.leagueId, member.userId), allowance: allowanceFor(tx, member, matchday.id) };
    },
    { behavior: 'immediate' },
  );
}

function assertSwappable(tx: Tx, member: MemberContext, input: TransferInput): void {
  const outgoing = tx
    .select({ position: players.position })
    .from(squadPlayers)
    .innerJoin(players, eq(players.id, squadPlayers.playerId))
    .where(
      and(
        eq(squadPlayers.leagueId, member.leagueId),
        eq(squadPlayers.userId, member.userId),
        eq(squadPlayers.playerId, input.outPlayerId),
      ),
    )
    .get();
  if (!outgoing) throw conflict('not_your_player', 'That player is not in your squad');

  const incoming = tx.select(playerColumns).from(players).where(eq(players.id, input.inPlayerId)).get();
  if (!incoming) throw notFound('player_not_found', 'Player not found');
  if (!incoming.active) throw conflict('player_unavailable', 'That player is no longer in the competition');

  const owner = tx
    .select({ userId: squadPlayers.userId })
    .from(squadPlayers)
    .where(and(eq(squadPlayers.leagueId, member.leagueId), eq(squadPlayers.playerId, input.inPlayerId)))
    .get();
  if (owner?.userId === member.userId) throw conflict('already_owned', 'You already have this player');
  if (owner) throw conflict('player_taken', 'Another manager already has this player');

  if (incoming.position !== outgoing.position) {
    throw conflict('position_mismatch', `Swap a ${outgoing.position} for another ${outgoing.position}`);
  }

  const before = getSquad(tx, member.leagueId, member.userId);
  assertWithinLimits([...before.filter((p) => p.id !== input.outPlayerId), incoming], before);
}

function applySwap(tx: Tx, member: MemberContext, matchdayId: number, input: TransferInput): void {
  tx.delete(squadPlayers)
    .where(and(eq(squadPlayers.leagueId, member.leagueId), eq(squadPlayers.playerId, input.outPlayerId)))
    .run();
  try {
    tx.insert(squadPlayers)
      .values({ leagueId: member.leagueId, userId: member.userId, playerId: input.inPlayerId, acquiredVia: 'transfer' })
      .run();
  } catch (error: unknown) {
    if (isUniqueViolation(error)) throw conflict('player_taken', 'Another manager already has this player');
    throw error;
  }
  tx.insert(transfers)
    .values({
      leagueId: member.leagueId,
      userId: member.userId,
      matchdayId,
      outPlayerId: input.outPlayerId,
      inPlayerId: input.inPlayerId,
    })
    .run();
}
