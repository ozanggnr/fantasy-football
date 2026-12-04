import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { POSITIONS, pickPlayerSchema } from '@ffp/shared';
import { requireSession } from '../auth/routes';
import { leagueParams, requireMember } from '../leagues/membership';
import { listPlayers, listSquads, pickPlayer } from './service';

const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;

const playerQuery = z.object({
  position: z.enum(POSITIONS).optional(),
  club: z.string().trim().min(1).max(60).optional(),
  q: z.string().trim().min(1).max(50).optional(),
  availability: z.enum(['all', 'free', 'owned']).default('all'),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function squadRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = requireSession;

  app.get('/api/leagues/:id/players', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    requireMember(app.db, request.sessionUser.id, id);
    return listPlayers(app.db, id, playerQuery.parse(request.query));
  });

  app.get('/api/leagues/:id/squads', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    requireMember(app.db, request.sessionUser.id, id);
    return { squads: listSquads(app.db, id) };
  });

  app.post('/api/leagues/:id/squad', { preHandler }, async (request, reply) => {
    const { id } = leagueParams.parse(request.params);
    const { playerId } = pickPlayerSchema.parse(request.body);
    const member = requireMember(app.db, request.sessionUser.id, id);
    return reply.code(201).send({ squad: pickPlayer(app.db, member, playerId, new Date()) });
  });
}
