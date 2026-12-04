import { randomInt } from 'node:crypto';
import { and, count, eq, sql } from 'drizzle-orm';
import { INVITE_ALPHABET, INVITE_CODE_LENGTH, type CreateLeagueInput, type JoinLeagueInput } from '@ffp/shared';
import type { Db } from '../../db/client';
import { leagueMembers, leagues, users } from '../../db/schema';
import { conflict, notFound } from '../../lib/errors';
import { isTriggerAbort, isUniqueViolation } from '../../lib/sqlite-errors';

/** Handle passed into db.transaction callbacks. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface MemberView {
  userId: number;
  username: string;
  teamName: string;
  color: string;
  isAdmin: boolean;
}

export interface LeagueView {
  id: number;
  name: string;
  season: string;
  maxManagers: number;
  memberCount: number;
  isAdmin: boolean;
  /** Only the league admin sees the invite code. */
  inviteCode?: string;
  members: MemberView[];
}

const MAX_INVITE_CODE_ATTEMPTS = 5;

export function generateInviteCode(): string {
  let code = '';
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
    code += INVITE_ALPHABET.charAt(randomInt(INVITE_ALPHABET.length));
  }
  return code;
}

/** Atomic create: league row + creator's membership, both or neither. */
export function createLeague(db: Db, userId: number, input: CreateLeagueInput, season: string): LeagueView {
  const leagueId = db.transaction(
    (tx) => {
      const league = insertLeagueWithUniqueCode(tx, userId, input, season);
      tx.insert(leagueMembers)
        .values({ leagueId: league.id, userId, teamName: input.teamName, color: input.color })
        .run();
      return league.id;
    },
    { behavior: 'immediate' },
  );
  return requireView(db, userId, leagueId);
}

function insertLeagueWithUniqueCode(tx: Tx, userId: number, input: CreateLeagueInput, season: string): { id: number } {
  for (let attempt = 0; attempt < MAX_INVITE_CODE_ATTEMPTS; attempt++) {
    try {
      return tx
        .insert(leagues)
        .values({
          name: input.name,
          inviteCode: generateInviteCode(),
          adminUserId: userId,
          season,
          maxManagers: input.maxManagers,
        })
        .returning({ id: leagues.id })
        .get();
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error('Could not generate a unique invite code');
}

/**
 * Join by invite code. Checks and insert run in one IMMEDIATE transaction, so two users
 * cannot both take the last seat. The DB trigger is a backstop for the same rule.
 */
export function joinLeague(db: Db, userId: number, input: JoinLeagueInput): LeagueView {
  const leagueId = db.transaction(
    (tx) => {
      const league = tx.select().from(leagues).where(eq(leagues.inviteCode, input.inviteCode)).get();
      if (!league) throw notFound('league_not_found', 'No league has that invite code');
      assertCanJoin(tx, league, userId, input.teamName);
      insertMember(tx, league.id, userId, input.teamName, input.color);
      return league.id;
    },
    { behavior: 'immediate' },
  );
  return requireView(db, userId, leagueId);
}

function assertCanJoin(
  tx: Tx,
  league: { id: number; maxManagers: number },
  userId: number,
  teamName: string,
): void {
  const alreadyMember = tx
    .select({ userId: leagueMembers.userId })
    .from(leagueMembers)
    .where(and(eq(leagueMembers.leagueId, league.id), eq(leagueMembers.userId, userId)))
    .get();
  if (alreadyMember) throw conflict('already_member', 'You are already in this league');

  const teamNameTaken = tx
    .select({ userId: leagueMembers.userId })
    .from(leagueMembers)
    .where(and(eq(leagueMembers.leagueId, league.id), sql`lower(${leagueMembers.teamName}) = lower(${teamName})`))
    .get();
  if (teamNameTaken) throw conflict('team_name_taken', 'That team name is taken in this league');

  const memberCount = tx
    .select({ n: count() })
    .from(leagueMembers)
    .where(eq(leagueMembers.leagueId, league.id))
    .get()?.n ?? 0;
  if (memberCount >= league.maxManagers) throw conflict('league_full', 'This league is full');
}

function insertMember(tx: Tx, leagueId: number, userId: number, teamName: string, color: string): void {
  try {
    tx.insert(leagueMembers).values({ leagueId, userId, teamName, color }).run();
  } catch (error: unknown) {
    if (isTriggerAbort(error, 'league_full')) throw conflict('league_full', 'This league is full');
    if (isUniqueViolation(error)) throw conflict('team_name_taken', 'That team name is taken in this league');
    throw error;
  }
}

/** Leagues the user belongs to. */
export function listLeaguesForUser(db: Db, userId: number): LeagueView[] {
  const memberships = db
    .select({ leagueId: leagueMembers.leagueId })
    .from(leagueMembers)
    .where(eq(leagueMembers.userId, userId))
    .all();
  return memberships.flatMap(({ leagueId }) => {
    const view = getLeagueViewForMember(db, userId, leagueId);
    return view ? [view] : [];
  });
}

/** Returns the league when the user is a member; null otherwise (caller answers 404). */
export function getLeagueViewForMember(db: Db, userId: number, leagueId: number): LeagueView | null {
  const league = db.select().from(leagues).where(eq(leagues.id, leagueId)).get();
  if (!league) return null;

  const members: MemberView[] = db
    .select({
      userId: leagueMembers.userId,
      username: users.username,
      teamName: leagueMembers.teamName,
      color: leagueMembers.color,
    })
    .from(leagueMembers)
    .innerJoin(users, eq(users.id, leagueMembers.userId))
    .where(eq(leagueMembers.leagueId, leagueId))
    .orderBy(leagueMembers.joinedAt)
    .all()
    .map((m) => ({ ...m, isAdmin: m.userId === league.adminUserId }));

  if (!members.some((m) => m.userId === userId)) return null;

  const isAdmin = league.adminUserId === userId;
  return {
    id: league.id,
    name: league.name,
    season: league.season,
    maxManagers: league.maxManagers,
    memberCount: members.length,
    isAdmin,
    ...(isAdmin ? { inviteCode: league.inviteCode } : {}),
    members,
  };
}

function requireView(db: Db, userId: number, leagueId: number): LeagueView {
  const view = getLeagueViewForMember(db, userId, leagueId);
  if (!view) throw notFound('league_not_found', 'League not found');
  return view;
}
