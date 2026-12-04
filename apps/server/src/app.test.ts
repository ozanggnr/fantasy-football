import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { openDb, runMigrations } from './db/client';
import { createTestContext, type TestContext } from './test/helpers';

let ctx: TestContext | undefined;

afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

describe('GET /api/health', () => {
  it('returns ok', async () => {
    ctx = await createTestContext();
    const response = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });
});

describe('trustProxy', () => {
  const clientIp = async (trustProxy: boolean | undefined): Promise<string> => {
    const database = openDb(':memory:');
    runMigrations(database);
    const app = buildApp({ db: database.db, trustProxy });
    app.get('/ip', async (request) => ({ ip: request.ip }));
    try {
      const response = await app.inject({ method: 'GET', url: '/ip', headers: { 'x-forwarded-for': '203.0.113.7' } });
      return (response.json() as { ip: string }).ip;
    } finally {
      await app.close();
      database.close();
    }
  };

  it('reads the real client address from X-Forwarded-For when enabled', async () => {
    expect(await clientIp(true)).toBe('203.0.113.7');
  });

  it('ignores X-Forwarded-For by default so clients cannot fake their address', async () => {
    expect(await clientIp(undefined)).not.toBe('203.0.113.7');
  });
});

describe('security headers', () => {
  it('forbids sniffing and framing and hides the referrer on every response', async () => {
    ctx = await createTestContext();
    const ok = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    const missing = await ctx.app.inject({ method: 'GET', url: '/api/nope' });
    for (const response of [ok, missing]) {
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('never lets API answers be cached', async () => {
    ctx = await createTestContext();
    const response = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
