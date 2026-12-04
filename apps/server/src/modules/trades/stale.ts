import { and, eq, inArray, ne } from 'drizzle-orm';
import { tradeOfferItems, tradeOffers } from '../../db/schema';
import type { Tx } from '../../lib/tx';

/**
 * Pending offers that name any of these players can no longer be honoured once the players change
 * owner, so mark them stale. `exceptOfferId` is the offer being accepted right now.
 */
export function markOffersStale(tx: Tx, leagueId: number, playerIds: readonly number[], now: Date, exceptOfferId?: number): void {
  if (playerIds.length === 0) return;
  const mentioning = tx
    .select({ id: tradeOfferItems.offerId })
    .from(tradeOfferItems)
    .where(inArray(tradeOfferItems.playerId, [...playerIds]));
  tx.update(tradeOffers)
    .set({ status: 'stale', resolvedAt: now })
    .where(
      and(
        eq(tradeOffers.leagueId, leagueId),
        eq(tradeOffers.status, 'pending'),
        inArray(tradeOffers.id, mentioning),
        ...(exceptOfferId === undefined ? [] : [ne(tradeOffers.id, exceptOfferId)]),
      ),
    )
    .run();
}
