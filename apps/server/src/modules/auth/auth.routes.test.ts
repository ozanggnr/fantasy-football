import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, sessionCookie, type TestContext } from '../../test/helpers';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await ctx.close();
});

const register = (username: string, password = 'correct-horse') =>
  ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password } });

describe('POST /api/auth/register', () => {
  it('creates the user, sets an httpOnly session cookie and returns the user without secrets', async () => {
    const res = await register('Ozan');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ user: { id: expect.any(Number), username: 'ozan' } });
    const cookie = res.headers['set-cookie'] as string;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(res.body).not.toContain('password');
  });

  it('rejects a duplicate username case-insensitively with 409', async () => {
    await register('ozan');
    const res = await register('OZAN');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('username_taken');
  });

  it('rejects invalid input with 400 and a validation message', async () => {
    const res = await register('a', 'short');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('invalid_input');
  });

  it('never stores the plain password', async () => {
    await register('ozan', 'correct-horse');
    const row = ctx.database.sqlite.prepare('SELECT password_hash FROM users').get() as { password_hash: string };
    expect(row.password_hash).not.toContain('correct-horse');
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with the right password and sets a session cookie', async () => {
    await register('ozan');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'Ozan', password: 'correct-horse' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.username).toBe('ozan');
    expect(() => sessionCookie(res.headers['set-cookie'])).not.toThrow();
  });

  it('returns the same generic 401 for wrong password and unknown user', async () => {
    await register('ozan');
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ozan', password: 'nope-nope' },
    });
    const unknown = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'ghost', password: 'nope-nope' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });
});

describe('GET /api/auth/me', () => {
  it('returns 401 without a session', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('returns the user for a valid session cookie', async () => {
    const reg = await register('ozan');
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: sessionCookie(reg.headers['set-cookie']) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.username).toBe('ozan');
  });

  it('returns 401 for a forged cookie', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: 'ffp_session=forged-token-value' },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the session so the cookie stops working', async () => {
    const reg = await register('ozan');
    const cookie = sessionCookie(reg.headers['set-cookie']);

    const out = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(out.statusCode).toBe(204);

    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it('stores only a hash of the session token', async () => {
    const reg = await register('ozan');
    const token = sessionCookie(reg.headers['set-cookie']).split('=')[1] ?? '';
    const rows = ctx.database.sqlite.prepare('SELECT id FROM sessions').pluck().all() as string[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toBe(token);
  });

  it('expires sessions past their expiry time', async () => {
    const reg = await register('ozan');
    const cookie = sessionCookie(reg.headers['set-cookie']);
    ctx.database.sqlite.prepare('UPDATE sessions SET expires_at = 0').run();
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });
});

describe('rate limiting on auth endpoints', () => {
  it('returns 429 after too many login attempts', async () => {
    await ctx.close();
    ctx = await createTestContext({ rateLimit: true });
    await register('ozan');
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'ozan', password: 'wrong-pass' },
      });
      last = res.statusCode;
    }
    expect(last).toBe(429);
  });
});
