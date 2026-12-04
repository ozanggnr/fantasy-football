import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { fixtures } from '../../db/schema';
import { ApiFootballError, type ApiErrorKind, type ApiFootballSource } from '../../integrations/apifootball/client';
import { syncFixtureStats, syncFixtures, syncPlayers } from '../../integrations/apifootball/sync';
import { AppError } from '../../lib/errors';
import { requireSession } from '../auth/routes';
import { scoreIfReady } from '../scoring/service';
import { manualStatsSchema, upsertManualStats } from './stats-service';

export interface AdminRoutesOptions {
  source: ApiFootballSource | undefined;
  adminUsernames: readonly string[];
  league: number;
  season: number;
}

const idParam = z.coerce.number().int().positive();

interface ApiFailure {
  status: number;
  code: string;
}

const API_FAILURES: Readonly<Record<ApiErrorKind, ApiFailure>> = {
  plan: { status: 502, code: 'api_plan_restricted' },
  auth: { status: 502, code: 'api_auth_failed' },
  budget: { status: 429, code: 'api_budget_exhausted' },
  daily_limit: { status: 429, code: 'api_budget_exhausted' },
  rate_limit: { status: 429, code: 'api_rate_limited' },
  network: { status: 502, code: 'api_unreachable' },
  http: { status: 502, code: 'api_error' },
  invalid_request: { status: 502, code: 'api_error' },
  invalid_response: { status: 502, code: 'api_error' },
};

/** Run an API-backed action; turn provider failures into clear HTTP errors the admin can act on. */
async function withApiErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error: unknown) {
    if (error instanceof ApiFootballError) {
      const { status, code } = API_FAILURES[error.kind];
      throw new AppError(status, code, error.message);
    }
    throw error;
  }
}

export async function adminRoutes(app: FastifyInstance, options: AdminRoutesOptions): Promise<void> {
  const admins = new Set(options.adminUsernames.map((name) => name.toLowerCase()));
  const syncOptions = { league: options.league, season: options.season };

  async function requireAdmin(request: FastifyRequest): Promise<void> {
    if (!admins.has(request.sessionUser.username.toLowerCase())) {
      throw new AppError(403, 'forbidden', 'Admins only');
    }
  }

  function requireSource(): ApiFootballSource {
    if (!options.source) {
      throw new AppError(503, 'api_not_configured', 'API_FOOTBALL_KEY is not set on the server');
    }
    return options.source;
  }

  const preHandler = [requireSession, requireAdmin];

  /** Stats changed: refresh the stored scores of that fixture's matchday now instead of at the next job tick. */
  function rescoreMatchdayOf(fixtureId: number): void {
    const fixture = app.db.select({ matchdayId: fixtures.matchdayId }).from(fixtures).where(eq(fixtures.id, fixtureId)).get();
    if (fixture) scoreIfReady(app.db, fixture.matchdayId, new Date());
  }

  app.post('/api/admin/sync/fixtures', { preHandler }, async () => {
    const source = requireSource();
    return withApiErrors(() => syncFixtures(app.db, source, syncOptions));
  });

  app.post('/api/admin/sync/players', { preHandler }, async () => {
    const source = requireSource();
    return withApiErrors(() => syncPlayers(app.db, source, syncOptions));
  });

  app.post('/api/admin/fixtures/:fixtureId/sync-stats', { preHandler }, async (request) => {
    const source = requireSource();
    const fixtureId = idParam.parse((request.params as { fixtureId?: string }).fixtureId);
    const result = await withApiErrors(() => syncFixtureStats(app.db, source, fixtureId));
    rescoreMatchdayOf(fixtureId);
    return result;
  });

  app.put('/api/admin/fixtures/:fixtureId/players/:playerId/stats', { preHandler }, async (request) => {
    const params = request.params as { fixtureId?: string; playerId?: string };
    const ids = { fixtureId: idParam.parse(params.fixtureId), playerId: idParam.parse(params.playerId) };
    const input = manualStatsSchema.parse(request.body ?? {});
    const stats = upsertManualStats(app.db, ids, input, request.sessionUser.id);
    rescoreMatchdayOf(ids.fixtureId);
    return { stats };
  });
}
