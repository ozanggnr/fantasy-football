import { eq } from 'drizzle-orm';
import type { LoginInput, RegisterInput } from '@ffp/shared';
import type { Db } from '../../db/client';
import { users } from '../../db/schema';
import { AppError, conflict } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/sqlite-errors';
import { hashPassword, verifyPassword } from './password';

export interface PublicUser {
  id: number;
  username: string;
}

let dummyHash: Promise<string> | undefined;

/** Used when the username is unknown, so login takes the same time either way. */
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('timing-equalizer-not-a-real-password');
  return dummyHash;
}

export async function registerUser(db: Db, input: RegisterInput): Promise<PublicUser> {
  const passwordHash = await hashPassword(input.password);
  try {
    return db
      .insert(users)
      .values({ username: input.username, passwordHash })
      .returning({ id: users.id, username: users.username })
      .get();
  } catch (error: unknown) {
    if (isUniqueViolation(error)) throw conflict('username_taken', 'That username is taken');
    throw error;
  }
}

export async function loginUser(db: Db, input: LoginInput): Promise<PublicUser> {
  const user = db.select().from(users).where(eq(users.username, input.username)).get();
  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !passwordOk) {
    throw new AppError(401, 'invalid_credentials', 'Wrong username or password');
  }
  return { id: user.id, username: user.username };
}
