import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createTradeSchema } from '@ffp/shared';
import { AppError } from '../../lib/errors';
import { requireSession } from '../auth/routes';
import { leagueParams, requireMember } from '../leagues/membership';
import { getSquad } from '../squad/service';
import { acceptOffer, cancelOffer, createOffer, listOffers, rejectOffer, type OfferView } from './service';

const OFFER_STATUSES = ['pending', 'accepted', 'rejected', 'cancelled', 'expired', 'stale'] as const;

const listQuery = z.object({ status: z.enum(OFFER_STATUSES).optional() });
const offerParams = leagueParams.extend({ offerId: z.coerce.number().int().positive() });

export async function tradeRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = requireSession;

  /** Tell the other party to refetch. Runs after the change is committed. */
  const notify = (userIds: number[], type: string, offer: OfferView, leagueId: number): void => {
    app.events.publish(userIds, { type, leagueId, offerId: offer.id });
  };

  app.get('/api/leagues/:id/trades', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    const { status } = listQuery.parse(request.query);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return { offers: listOffers(app.db, member, new Date(), status) };
  });

  app.post('/api/leagues/:id/trades', { preHandler }, async (request, reply) => {
    const { id } = leagueParams.parse(request.params);
    const input = createTradeSchema.parse(request.body);
    const member = requireMember(app.db, request.sessionUser.id, id);
    const offer = createOffer(app.db, member, input, new Date());
    notify([offer.toUserId], 'trade_offer_received', offer, id);
    return reply.code(201).send({ offer });
  });

  app.post('/api/leagues/:id/trades/:offerId/accept', { preHandler }, async (request) => {
    const { id, offerId } = offerParams.parse(request.params);
    const member = requireMember(app.db, request.sessionUser.id, id);
    const { outcome, offer } = acceptOffer(app.db, member, offerId, new Date());
    if (outcome === 'stale') {
      throw new AppError(409, 'trade_stale', 'A player in this offer changed owner, so the offer was closed');
    }
    if (outcome === 'expired') {
      throw new AppError(409, 'trade_expired', 'This offer was for an earlier matchday and has expired');
    }
    notify([offer.fromUserId, offer.toUserId], 'trade_accepted', offer, id);
    return { offer, squad: getSquad(app.db, id, member.userId) };
  });

  app.post('/api/leagues/:id/trades/:offerId/reject', { preHandler }, async (request) => {
    const { id, offerId } = offerParams.parse(request.params);
    const member = requireMember(app.db, request.sessionUser.id, id);
    const offer = rejectOffer(app.db, member, offerId, new Date());
    notify([offer.fromUserId], 'trade_rejected', offer, id);
    return { offer };
  });

  app.post('/api/leagues/:id/trades/:offerId/cancel', { preHandler }, async (request) => {
    const { id, offerId } = offerParams.parse(request.params);
    const member = requireMember(app.db, request.sessionUser.id, id);
    const offer = cancelOffer(app.db, member, offerId, new Date());
    notify([offer.toUserId], 'trade_cancelled', offer, id);
    return { offer };
  });
}
