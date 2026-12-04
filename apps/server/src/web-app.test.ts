import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerWebApp } from './web-app';

let root: string;
let app: FastifyInstance;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'ffp-web-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(root, 'manifest.webmanifest'), '{}');
  app = Fastify();
  app.get('/api/health', async () => ({ ok: true }));
  await registerWebApp(app, root);
  await app.ready();
});

afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe('registerWebApp', () => {
  it('serves index.html at the root and never caches it', async () => {
    const response = await get('/');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<title>app</title>');
    expect(response.headers['cache-control']).toBe('no-cache');
  });

  it('falls back to index.html for client-side routes', async () => {
    const response = await get('/leagues/1/club');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<title>app</title>');
  });

  it('serves hashed assets as long-lived immutable files', async () => {
    const response = await get('/assets/app-abc123.js');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('immutable');
  });

  it('answers a missing asset with 404, not the app shell', async () => {
    const response = await get('/assets/missing.js');
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('<title>');
  });

  it('answers an unknown API path with a JSON 404, not the app shell', async () => {
    const response = await get('/api/nope');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: { code: 'not_found', message: 'Not found' } });
  });

  it('leaves real API routes alone', async () => {
    expect((await get('/api/health')).json()).toEqual({ ok: true });
  });

  it('does not fall back for non-GET requests', async () => {
    const response = await app.inject({ method: 'POST', url: '/leagues/1/club' });
    expect(response.statusCode).toBe(404);
  });

  it('sends a content security policy that allows player photos and nothing foreign', async () => {
    const csp = String((await get('/')).headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('img-src');
    expect(csp).toContain('https://media.api-sports.io');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('does not let a path climb out of the web folder', async () => {
    const response = await get('/..%2f..%2fpackage.json');
    expect(response.body).not.toContain('"name"');
  });
});
