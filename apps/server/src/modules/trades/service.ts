import { and, desc, eq, inArray, lte, or } from 'drizzle-orm';
import type { CreateTradeInput } from '@ffp/shared';
import type { Db } from '../../db/client';
import { leagueMembers, matchdays, players, squadPlayers, tradeOfferItems, tradeOffers } from '../../db/schema';
import { AppError, conflict, notFound } from '../../lib/errors';
import type { Tx } from '../../lib/tx';
import { swapPlayersInLineups } from '../lineup/adjust';
import type { MemberContext } from '../leagues/membership';
import { currentMatchday, isLocked } from '../matchdays/current';
import { getSquad, playerColumns, type SquadPlayerView } from '../squad/service';
import { pairByPosition, swapKeepsSquadValid, type Owned } from './rules';
import { markOffersStale } from './stale';

type Reader = Pick<Db, 'select'>;
type OfferRow = typeof tradeOffers.$inferSelect;
export type OfferStatus = OfferRow['status'];

export interface OfferView {
  id: number;
  status: OfferStatus;
  message: string | null;
  fromUserId: number;
  fromTeam: string;
  toUserId: number;
  toTeam: string;
  createdAt: Date;
  resolvedAt: Date | null;
  /** Sender's players. */
  give: SquadPlayerView[];
  /** Recipient's players. */
  receive: SquadPlayerView[];
}

export type AcceptOutcome = 'accepted' | 'stale' | 'expired';

const MAX_OFFERS_LISTED = 100;

const toOwned = (p: SquadPlayerView): Owned => ({ id: p.id, position: p.position, club: p.club, price: p.price });

/** Pending offers whose matchday has locked can never be accepted. Returns how many were expired. */
export function expireLockedOffers(db: Db, now: Date): number {
  const locked = db.select({ id: matchdays.id }).from(matchdays).where(lte(matchdays.lockAt, now));
  return db
    .update(tradeOffers)
    .set({ status: 'expired', resolvedAt: now })
    .where(and(eq(tradeOffers.status, 'pending'), inArray(tradeOffers.matchdayId, locked)))
    .run().changes;
}

function loadViews(db: Reader, leagueId: number, rows: readonly OfferRow[]): OfferView[] {
  if (rows.length === 0) return [];
  const teams = new Map(
    db
      .select({ userId: leagueMembers.userId, teamName: leagueMembers.teamName })
      .from(leagueMembers)
      .where(eq(leagueMembers.leagueId, leagueId))
      .all()
      .map((m) => [m.userId, m.teamName]),
  );
  const items = db
    .select({ ...playerColumns, offerId: tradeOfferItems.offerId, giverUserId: tradeOfferItems.giverUserId })
    .from(tradeOfferItems)
    .innerJoin(players, eq(players.id, tradeOfferItems.playerId))
    .where(inArray(tradeOfferItems.offerId, rows.map((r) => r.id)))
    .all();

  return rows.map((row) => {
    const mine = items.filter((i) => i.offerId === row.id);
    const strip = ({ offerId: _o, giverUserId: _g, ...player }: (typeof mine)[number]): SquadPlayerView => player;
    return {
      id: row.id,
      status: row.status,
      message: row.message,
      fromUserId: row.fromUserId,
      fromTeam: teams.get(row.fromUserId) ?? '',
      toUserId: row.toUserId,
      toTeam: teams.get(row.toUserId) ?? '',
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
      give: mine.filter((i) => i.giverUserId === row.fromUserId).map(strip),
      receive: mine.filter((i) => i.giverUserId === row.toUserId).map(strip),
    };
  });
}

function loadOne(db: Reader, leagueId: number, offerId: number): OfferView {
  const row = db.select().from(tradeOffers).where(eq(tradeOffers.id, offerId)).get();
  if (!row) throw notFound('trade_not_found', 'Trade offer not found');
  return loadViews(db, leagueId, [row])[0] as OfferView;
}

/** Offers the caller sent or received, newest first. Expires locked offers first so statuses are current. */
export function listOffers(db: Db, member: MemberContext, now: Date, status?: OfferStatus): OfferView[] {
  expireLockedOffers(db, now);
  const involvesMe = or(eq(tradeOffers.fromUserId, member.userId), eq(tradeOffers.toUserId, member.userId));
  const rows = db
    .select()
    .from(tradeOffers)
    .where(and(eq(tradeOffers.leagueId, member.leagueId), involvesMe, ...(status ? [eq(tradeOffers.status, status)] : [])))
    .orderBy(desc(tradeOffers.id))
    .limit(MAX_OFFERS_LISTED)
    .all();
  return loadViews(db, member.leagueId, rows);
}

/** Offer a swap. Nothing moves until the recipient accepts. */
export function createOffer(db: Db, member: MemberContext, input: CreateTradeInput, now: Date): OfferView {
  const offerId = db.transaction(
    (tx) => {
      const matchday = currentMatchday(tx, member.season);
      if (!matchday) throw conflict('no_matchday', 'No matchday is scheduled yet');
      if (isLocked(matchday, now)) throw conflict('matchday_locked', 'The matchday is locked. Trades reopen after the last match');
      if (input.toUserId === member.userId) throw conflict('trade_with_self', 'You cannot trade with yourself');

      const recipient = tx
        .select({ userId: leagueMembers.userId })
        .from(leagueMembers)
        .where(and(eq(leagueMembers.leagueId, member.leagueId), eq(leagueMembers.userId, input.toUserId)))
        .get();
      if (!recipient) throw notFound('member_not_found', 'That manager is not in this league');

      const mine = getSquad(tx, member.leagueId, member.userId);
      const theirs = getSquad(tx, member.leagueId, input.toUserId);
      const give = pick(mine, input.give, () => conflict('not_your_player', 'You can only offer players from your squad'));
      const receive = pick(theirs, input.receive, () => conflict('not_their_player', 'You can only ask for players in their squad'));
      const legal =
        swapKeepsSquadValid(mine.map(toOwned), give.map(toOwned), receive.map(toOwned)) &&
        swapKeepsSquadValid(theirs.map(toOwned), receive.map(toOwned), give.map(toOwned));
      if (!legal) {
        throw conflict(
          'trade_unbalanced',
          'That swap would break a squad rule: players per position, the budget, or 4 players per club',
        );
      }

      const offer = tx
        .insert(tradeOffers)
        .values({
          leagueId: member.leagueId,
          matchdayId: matchday.id,
          fromUserId: member.userId,
          toUserId: input.toUserId,
          message: input.message || null,
        })
        .returning({ id: tradeOffers.id })
        .get();
      tx.insert(tradeOfferItems)
        .values([
          ...give.map((p) => ({ offerId: offer.id, playerId: p.id, giverUserId: member.userId })),
          ...receive.map((p) => ({ offerId: offer.id, playerId: p.id, giverUserId: input.toUserId })),
        ])
        .run();
      return offer.id;
    },
    { behavior: 'immediate' },
  );
  return loadOne(db, member.leagueId, offerId);
}

function pick(squad: readonly SquadPlayerView[], ids: readonly number[], fail: () => AppError): SquadPlayerView[] {
  const byId = new Map(squad.map((p) => [p.id, p]));
  return ids.map((id) => {
    const player = byId.get(id);
    if (!player) throw fail();
    return player;
  });
}

/** A participant's pending-or-not offer row; anyone else gets the same 404 as a missing offer. */
function requireOffer(tx: Tx, member: MemberContext, offerId: number): OfferRow {
  const row = tx
    .select()
    .from(tradeOffers)
    .where(and(eq(tradeOffers.id, offerId), eq(tradeOffers.leagueId, member.leagueId)))
    .get();
  if (!row || (row.fromUserId !== member.userId && row.toUserId !== member.userId)) {
    throw notFound('trade_not_found', 'Trade offer not found');
  }
  return row;
}

function closeOffer(tx: Tx, offerId: number, status: OfferStatus, now: Date): void {
  tx.update(tradeOffers).set({ status, resolvedAt: now }).where(eq(tradeOffers.id, offerId)).run();
}

/** Recipient says no. */
export function rejectOffer(db: Db, member: MemberContext, offerId: number, now: Date): OfferView {
  return resolveByParty(db, member, offerId, 'rejected', now);
}

/** Sender takes the offer back. */
export function cancelOffer(db: Db, member: MemberContext, offerId: number, now: Date): OfferView {
  return resolveByParty(db, member, offerId, 'cancelled', now);
}

function resolveByParty(db: Db, member: MemberContext, offerId: number, status: 'rejected' | 'cancelled', now: Date): OfferView {
  db.transaction(
    (tx) => {
      const offer = requireOffer(tx, member, offerId);
      const allowed = status === 'rejected' ? offer.toUserId : offer.fromUserId;
      if (allowed !== member.userId) {
        throw new AppError(403, 'forbidden', status === 'rejected' ? 'Only the recipient can reject' : 'Only the sender can cancel');
      }
      if (offer.status !== 'pending') throw conflict('trade_not_pending', 'This offer is no longer open');
      closeOffer(tx, offer.id, status, now);
    },
    { behavior: 'immediate' },
  );
  return loadOne(db, member.leagueId, offerId);
}

/**
 * Recipient accepts. Everything is re-checked and swapped in one IMMEDIATE transaction: still pending,
 * matchday still open, every player still with the manager who offered him, both squads still legal.
 * A stale or expired offer is closed (and that is committed) instead of throwing, so the caller can report it.
 */
export function acceptOffer(db: Db, member: MemberContext, offerId: number, now: Date): { outcome: AcceptOutcome; offer: OfferView } {
  const outcome = db.transaction(
    (tx): AcceptOutcome => {
      const offer = requireOffer(tx, member, offerId);
      if (offer.toUserId !== member.userId) throw new AppError(403, 'forbidden', 'Only the recipient can accept');
      if (offer.status !== 'pending') throw conflict('trade_not_pending', 'This offer is no longer open');

      const matchday = currentMatchday(tx, member.season);
      if (matchday && isLocked(matchday, now)) throw conflict('matchday_locked', 'The matchday is locked. This offer will expire');
      if (!matchday || matchday.id !== offer.matchdayId) {
        closeOffer(tx, offer.id, 'expired', now);
        return 'expired';
      }

      const swap = loadSwap(tx, offer);
      if (!swap) {
        closeOffer(tx, offer.id, 'stale', now);
        return 'stale';
      }
      moveAndAdjust(tx, member, offer, swap, now);
      return 'accepted';
    },
    { behavior: 'immediate' },
  );
  return { outcome, offer: loadOne(db, member.leagueId, offerId) };
}

interface Swap {
  give: SquadPlayerView[];
  receive: SquadPlayerView[];
}

/** The offer's players, or null when someone changed owner or a squad would no longer be legal. */
function loadSwap(tx: Tx, offer: OfferRow): Swap | null {
  const give = getSquad(tx, offer.leagueId, offer.fromUserId);
  const receive = getSquad(tx, offer.leagueId, offer.toUserId);
  const items = tx.select().from(tradeOfferItems).where(eq(tradeOfferItems.offerId, offer.id)).all();
  const giveIds = items.filter((i) => i.giverUserId === offer.fromUserId).map((i) => i.playerId);
  const receiveIds = items.filter((i) => i.giverUserId === offer.toUserId).map((i) => i.playerId);

  const giving = give.filter((p) => giveIds.includes(p.id));
  const receiving = receive.filter((p) => receiveIds.includes(p.id));
  if (giving.length !== giveIds.length || receiving.length !== receiveIds.length) return null;

  const valid =
    swapKeepsSquadValid(give.map(toOwned), giving.map(toOwned), receiving.map(toOwned)) &&
    swapKeepsSquadValid(receive.map(toOwned), receiving.map(toOwned), giving.map(toOwned));
  return valid ? { give: giving, receive: receiving } : null;
}

function moveAndAdjust(tx: Tx, member: MemberContext, offer: OfferRow, swap: Swap, now: Date): void {
  const moved = [...swap.give, ...swap.receive].map((p) => p.id);
  tx.delete(squadPlayers)
    .where(and(eq(squadPlayers.leagueId, offer.leagueId), inArray(squadPlayers.playerId, moved)))
    .run();
  tx.insert(squadPlayers)
    .values([
      ...swap.give.map((p) => ({ leagueId: offer.leagueId, userId: offer.toUserId, playerId: p.id, acquiredVia: 'trade' as const })),
      ...swap.receive.map((p) => ({ leagueId: offer.leagueId, userId: offer.fromUserId, playerId: p.id, acquiredVia: 'trade' as const })),
    ])
    .run();
  closeOffer(tx, offer.id, 'accepted', now);

  const sides: Array<[number, SquadPlayerView[], SquadPlayerView[]]> = [
    [offer.fromUserId, swap.give, swap.receive],
    [offer.toUserId, swap.receive, swap.give],
  ];
  for (const [userId, leaving, arriving] of sides) {
    const { replacements } = pairByPosition(leaving.map(toOwned), arriving.map(toOwned));
    swapPlayersInLineups(tx, { leagueId: offer.leagueId, userId, season: member.season }, replacements, leaving.map((p) => p.id), now);
  }
  markOffersStale(tx, offer.leagueId, moved, now, offer.id);
}
