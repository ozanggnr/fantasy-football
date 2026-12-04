import type { FastifyInstance } from 'fastify';
import { transferSchema } from '@ffp/shared';
import { requireSession } from '../auth/routes';
import { leagueParams, requireMember } from '../leagues/membership';
import { getTransferInfo, makeTransfer } from './service';

export async function transferRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = requireSession;

  app.get('/api/leagues/:id/transfers', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return getTransferInfo(app.db, member, new Date());
  });

  app.post('/api/leagues/:id/transfers', { preHandler }, async (request, reply) => {
    const { id } = leagueParams.parse(request.params);
    const input = transferSchema.parse(request.body);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return reply.code(201).send(makeTransfer(app.db, member, input, new Date()));
  });
}
