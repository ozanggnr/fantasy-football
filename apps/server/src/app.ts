import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { seasonLabel } from '@ffp/shared';
import { ZodError } from 'zod';
import type { Db } from './db/client';
import { AppError } from './lib/errors';
import type { ApiFootballSource } from './integrations/apifootball/client';
import { adminRoutes } from './modules/admin/routes';
import { authRoutes } from './modules/auth/routes';
import { EventHub } from './modules/events/hub';
import { eventRoutes } from './modules/events/routes';
import type { SessionUser } from './modules/auth/sessions';
import { leaderboardRoutes } from './modules/leaderboard/routes';
import { leagueRoutes } from './modules/leagues/routes';
import { lineupRoutes } from './modules/lineup/routes';
import { squadRoutes } from './modules/squad/routes';
import { tradeRoutes } from './modules/trades/routes';
import { transferRoutes } from './modules/transfers/routes';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    events: EventHub;
  }
  interface FastifyRequest {
    /** Set by requireSession on protected routes. */
    sessionUser: SessionUser;
  }
}

export interface BuildAppOptions {
  db: Db;
  logger?: boolean;
  /** Shared in-process event hub; a fresh one per app when omitted. */
  events?: EventHub;
  /** True behind a reverse proxy that sets X-Forwarded-For (Fly, nginx). Otherwise the proxy's address would be every client's address, and the rate limits would hit everyone at once. */
  trustProxy?: boolean;
  /** Off in tests unless a test is checking limits. */
  rateLimit?: boolean;
  /** Absent when API_FOOTBALL_KEY is not set; admin sync endpoints then answer 503. */
  apiFootball?: ApiFootballSource;
  adminUsernames?: readonly string[];
  apiFootballLeague?: number;
  apiFootballSeason?: number;
}

const DEFAULT_LEAGUE_ID = 2;
const DEFAULT_SEASON = 2026;

export type BuiltApp = FastifyInstance;

type ErrorBody = { error: { code: string; message: string } };

function sendError(reply: FastifyReply, statusCode: number, code: string, message: string): FastifyReply {
  const body: ErrorBody = { error: { code, message } };
  return reply.code(statusCode).send(body);
}

/** Single place that maps failures to HTTP. Unknown errors are logged, never shown to the client. */
function handleError(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof AppError) return sendError(reply, error.statusCode, error.code, error.message);
  if (error instanceof ZodError) {
    return sendError(reply, 400, 'invalid_input', error.issues[0]?.message ?? 'Invalid input');
  }
  const status = (error as FastifyError).statusCode;
  if (status === 429) return sendError(reply, 429, 'rate_limited', 'Too many requests, slow down');
  if (status !== undefined && status < 500) return sendError(reply, status, 'bad_request', error.message);
  request.log.error({ err: error }, 'unhandled error');
  return sendError(reply, 500, 'internal', 'Something went wrong');
}

/** Build the Fastify instance. Feature routes live under apps/server/src/modules/<feature>. */
export function buildApp(options: BuildAppOptions): BuiltApp {
  const app = Fastify({ logger: options.logger ?? false, trustProxy: options.trustProxy ?? false });

  app.decorate('db', options.db);
  app.decorate('events', options.events ?? new EventHub());
  app.register(fastifyCookie);
  if (options.rateLimit) {
    app.register(rateLimit, { global: false });
  }
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    if (request.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });
  app.setErrorHandler(handleError);

  app.get('/api/health', async () => ({ ok: true }));
  app.register(authRoutes);
  const league = options.apiFootballLeague ?? DEFAULT_LEAGUE_ID;
  const season = options.apiFootballSeason ?? DEFAULT_SEASON;
  app.register(leagueRoutes, { season: seasonLabel(season) });
  app.register(squadRoutes);
  app.register(lineupRoutes);
  app.register(transferRoutes);
  app.register(tradeRoutes);
  app.register(leaderboardRoutes);
  app.register(eventRoutes);
  app.register(adminRoutes, {
    source: options.apiFootball,
    adminUsernames: options.adminUsernames ?? [],
    league,
    season,
  });

  return app;
}
