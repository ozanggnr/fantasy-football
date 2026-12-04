import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createLeagueSchema, joinLeagueSchema } from '@ffp/shared';
import { notFound } from '../../lib/errors';
import { requireSession } from '../auth/routes';
import { createLeague, getLeagueViewForMember, joinLeague, listLeaguesForUser } from './service';

export interface LeagueRoutesOptions {
  /** Season key new leagues get; the same key the fixture sync writes on matchdays (see seasonLabel). */
  season: string;
}

/** Invite codes are guessable enough to need a limit. */
const JOIN_RATE_LIMIT = { max: 20, timeWindow: '1 minute' } as const;

const leagueIdParams = z.object({ id: z.coerce.number().int().positive() });

export async function leagueRoutes(app: FastifyInstance, options: LeagueRoutesOptions): Promise<void> {
  app.post('/api/leagues', { preHandler: requireSession }, async (request, reply) => {
    const input = createLeagueSchema.parse(request.body);
    const league = createLeague(app.db, request.sessionUser.id, input, options.season);
    return reply.code(201).send({ league });
  });

  app.post('/api/leagues/join', { preHandler: requireSession, config: { rateLimit: JOIN_RATE_LIMIT } }, async (request, reply) => {
    const input = joinLeagueSchema.parse(request.body);
    const league = joinLeague(app.db, request.sessionUser.id, input);
    return reply.send({ league });
  });

  app.get('/api/leagues', { preHandler: requireSession }, async (request, reply) => {
    return reply.send({ leagues: listLeaguesForUser(app.db, request.sessionUser.id) });
  });

  app.get('/api/leagues/:id', { preHandler: requireSession }, async (request, reply) => {
    const { id } = leagueIdParams.parse(request.params);
    const league = getLeagueViewForMember(app.db, request.sessionUser.id, id);
    if (!league) throw notFound('league_not_found', 'League not found');
    return reply.send({ league });
  });
}
