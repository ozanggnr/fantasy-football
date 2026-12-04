import { basename, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const YEAR_SECONDS = 31_536_000;

/**
 * The app is one origin: scripts, styles, fonts and the manifest come from here; player photos come
 * from API-Football's image host; live updates use same-origin SSE. Inline styles are allowed because
 * React sets style attributes (drag transforms); inline and eval scripts are not.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://media.api-sports.io",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const isApiPath = (url: string): boolean => url.startsWith('/api/') || url === '/api';

/** A client route has no file extension; `/assets/x.js` or `/favicon.ico` that is missing must stay a 404. */
const isClientRoute = (url: string): boolean => {
  const path = url.split('?')[0] ?? '';
  return !isApiPath(path) && !path.startsWith('/assets/') && !basename(path).includes('.');
};

/**
 * Serve the built web app from `root` and fall back to index.html for client-side routes.
 * Call after all API routes are registered. API paths keep their JSON 404.
 */
export async function registerWebApp(app: FastifyInstance, root: string): Promise<void> {
  await app.register(fastifyStatic, {
    root,
    cacheControl: false,
    setHeaders: (reply, path) => {
      const immutable = path.includes(`${sep}assets${sep}`);
      reply.header('cache-control', immutable ? `public, max-age=${YEAR_SECONDS}, immutable` : 'no-cache');
    },
  });

  app.addHook('onSend', async (request, reply) => {
    if (!isApiPath(request.url)) reply.header('content-security-policy', CONTENT_SECURITY_POLICY);
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.method === 'GET' && isClientRoute(request.url)) {
      return reply.header('cache-control', 'no-cache').type('text/html').sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
  });
}
