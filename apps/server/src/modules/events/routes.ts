import type { FastifyInstance } from 'fastify';
import { AppError } from '../../lib/errors';
import { requireSession } from '../auth/routes';
import type { ServerEvent } from './hub';

/** Comment line sent on idle connections so proxies and phones do not drop them. */
const HEARTBEAT_MS = 25_000;
/** A few tabs and devices per manager; more than that is a leak or abuse. */
const MAX_CONNECTIONS_PER_USER = 5;

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/events', { preHandler: requireSession }, (request, reply) => {
    const userId = request.sessionUser.id;
    if (app.events.connections(userId) >= MAX_CONNECTIONS_PER_USER) {
      throw new AppError(429, 'too_many_connections', 'Too many open event streams');
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    raw.write(': connected\n\n');

    const send = (event: ServerEvent): void => {
      raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = app.events.subscribe(userId, send);
    const heartbeat = setInterval(() => raw.write(': keep-alive\n\n'), HEARTBEAT_MS);
    heartbeat.unref();

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
