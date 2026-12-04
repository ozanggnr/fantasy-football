import type { FastifyInstance } from 'fastify';
import { saveLineupSchema } from '@ffp/shared';
import { requireSession } from '../auth/routes';
import { leagueParams, requireMember } from '../leagues/membership';
import { getLineupState, saveLineup } from './service';

export async function lineupRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = requireSession;

  app.get('/api/leagues/:id/lineup', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return getLineupState(app.db, member, new Date());
  });

  app.put('/api/leagues/:id/lineup', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    const input = saveLineupSchema.parse(request.body);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return saveLineup(app.db, member, input, new Date());
  });
}
