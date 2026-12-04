import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { sessions, users } from '../../db/schema';

export const SESSION_COOKIE = 'ffp_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;

export interface SessionUser {
  id: number;
  username: string;
}

/** Only this hash is stored. A leaked database does not leak live session tokens. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(db: Db, userId: number, now: number = Date.now()): string {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  db.insert(sessions)
    .values({
      id: hashToken(token),
      userId,
      expiresAt: new Date(now + SESSION_TTL_MS),
      createdAt: new Date(now),
    })
    .run();
  return token;
}

/** Returns the session's user, or null when the token is missing, unknown or expired. */
export function resolveSession(db: Db, token: string | undefined, now: number = Date.now()): SessionUser | null {
  if (!token) return null;
  const row = db
    .select({ id: users.id, username: users.username })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, new Date(now))))
    .get();
  return row ?? null;
}

export function revokeSession(db: Db, token: string | undefined): void {
  if (!token) return;
  db.delete(sessions).where(eq(sessions.id, hashToken(token))).run();
}
