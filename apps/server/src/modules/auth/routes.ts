import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { loginSchema, registerSchema } from '@ffp/shared';
import { unauthorized } from '../../lib/errors';
import { loginUser, registerUser } from './service';
import { createSession, resolveSession, revokeSession, SESSION_COOKIE, SESSION_TTL_MS } from './sessions';

/** Per IP, per route. Blunts password guessing and sign-up spam. */
const AUTH_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;

function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
    secure: process.env.NODE_ENV === 'production',
  });
}

/** preHandler for protected routes. Sets request.sessionUser or answers 401. */
export async function requireSession(request: FastifyRequest): Promise<void> {
  const user = resolveSession(request.server.db, request.cookies[SESSION_COOKIE]);
  if (!user) throw unauthorized();
  request.sessionUser = user;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/register', { config: { rateLimit: AUTH_RATE_LIMIT } }, async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const user = await registerUser(app.db, input);
    setSessionCookie(reply, createSession(app.db, user.id));
    return reply.code(201).send({ user });
  });

  app.post('/api/auth/login', { config: { rateLimit: AUTH_RATE_LIMIT } }, async (request, reply) => {
    const input = loginSchema.parse(request.body);
    const user = await loginUser(app.db, input);
    setSessionCookie(reply, createSession(app.db, user.id));
    return reply.send({ user });
  });

  app.post('/api/auth/logout', async (request, reply) => {
    revokeSession(app.db, request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { preHandler: requireSession }, async (request, reply) => {
    return reply.send({ user: request.sessionUser });
  });
}
