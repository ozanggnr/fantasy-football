import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound } from '../../lib/errors';
import { requireSession } from '../auth/routes';
import { leagueParams, requireMember } from '../leagues/membership';
import { getMatchdayTable, getStandings } from './service';

const matchdayParams = leagueParams.extend({ matchdayId: z.coerce.number().int().positive() });

export async function leaderboardRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = requireSession;

  app.get('/api/leagues/:id/leaderboard', { preHandler }, async (request) => {
    const { id } = leagueParams.parse(request.params);
    requireMember(app.db, request.sessionUser.id, id);
    return getStandings(app.db, id);
  });

  app.get('/api/leagues/:id/matchdays/:matchdayId/scores', { preHandler }, async (request) => {
    const { id, matchdayId } = matchdayParams.parse(request.params);
    requireMember(app.db, request.sessionUser.id, id);
    const table = getMatchdayTable(app.db, id, matchdayId);
    if (!table) throw notFound('matchday_not_scored', 'This matchday has no scores yet');
    return table;
  });
}
