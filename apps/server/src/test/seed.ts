import { inArray } from 'drizzle-orm';
import { fixtures, matchdays, playerStats, players, squadPlayers } from '../db/schema';
import { sessionCookie, type TestContext } from './helpers';

export interface TestUser {
  id: number;
  cookie: string;
}

export async function registerUser(ctx: TestContext, username: string): Promise<TestUser> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'correct-horse' },
  });
  return { id: res.json().user.id as number, cookie: sessionCookie(res.headers['set-cookie']) };
}

export async function createLeagueAs(
  ctx: TestContext,
  user: TestUser,
  teamName = 'Owner FC',
): Promise<{ id: number; inviteCode: string }> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/leagues',
    headers: { cookie: user.cookie },
    payload: { name: 'Test League', teamName, color: '#ff3b6b', maxManagers: 5 },
  });
  const { league } = res.json();
  return { id: league.id as number, inviteCode: league.inviteCode as string };
}

export async function joinLeagueAs(
  ctx: TestContext,
  user: TestUser,
  inviteCode: string,
  teamName: string,
): Promise<void> {
  await ctx.app.inject({
    method: 'POST',
    url: '/api/leagues/join',
    headers: { cookie: user.cookie },
    payload: { inviteCode, teamName, color: '#00ff88' },
  });
}

export type PlayerIds = Record<'GK' | 'DEF' | 'MID' | 'FWD', number[]>;

/** Pool big enough for two full squads (2/5/5/3 each) plus spare free agents. */
const POOL_SIZE = { GK: 6, DEF: 14, MID: 14, FWD: 8 } as const;

let nextApiId = 1;

/** 5.0m each: a full squad of 15 costs 75.0m, comfortably inside the budget. */
export const DEFAULT_TEST_PRICE = 50;

/** Change a seeded player's club or price for a limit test. */
export function updatePlayers(ctx: TestContext, ids: number[], values: { club?: string; price?: number }): void {
  ctx.database.db.update(players).set(values).where(inArray(players.id, ids)).run();
}

export function seedPlayers(ctx: TestContext): PlayerIds {
  const ids: PlayerIds = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const position of ['GK', 'DEF', 'MID', 'FWD'] as const) {
    for (let i = 1; i <= POOL_SIZE[position]; i++) {
      const apiId = nextApiId++;
      const row = ctx.database.db
        .insert(players)
        .values({ apiId, name: `${position} ${i}`, club: `Club ${apiId}`, position, price: DEFAULT_TEST_PRICE })
        .returning({ id: players.id })
        .get();
      ids[position].push(row.id);
    }
  }
  return ids;
}

export interface SeedMatchday {
  sortOrder?: number;
  lockAt: Date;
  status?: 'upcoming' | 'locked' | 'live' | 'finished';
  season?: string;
}

export function seedMatchday(ctx: TestContext, options: SeedMatchday): number {
  const sortOrder = options.sortOrder ?? 1;
  return ctx.database.db
    .insert(matchdays)
    .values({
      season: options.season ?? '2026-27',
      round: `Round ${sortOrder}`,
      sortOrder,
      firstKickoff: options.lockAt,
      lockAt: options.lockAt,
      status: options.status ?? 'upcoming',
    })
    .returning({ id: matchdays.id })
    .get().id;
}

export const HOUR_MS = 60 * 60 * 1000;
export const inHours = (hours: number): Date => new Date(Date.now() + hours * HOUR_MS);

/** A full valid squad: 2 GK, 5 DEF, 5 MID, 3 FWD taken from the pool, offset by `skip` per position. */
export function squadFromPool(pool: PlayerIds, skip = 0): number[] {
  return [
    ...pool.GK.slice(skip * 2, skip * 2 + 2),
    ...pool.DEF.slice(skip * 5, skip * 5 + 5),
    ...pool.MID.slice(skip * 5, skip * 5 + 5),
    ...pool.FWD.slice(skip * 3, skip * 3 + 3),
  ];
}

/** Put players straight into a manager's squad (skips the pick rules; those have their own tests). */
export function giveSquad(ctx: TestContext, leagueId: number, userId: number, playerIds: number[]): void {
  for (const playerId of playerIds) {
    ctx.database.db.insert(squadPlayers).values({ leagueId, userId, playerId, acquiredVia: 'pick' }).run();
  }
}

/** 4-4-2 lineup body for a squad laid out by squadFromPool (GK 0-1, DEF 2-6, MID 7-11, FWD 12-14). */
export function lineup442Payload(squad: number[], over: Record<string, unknown> = {}): Record<string, unknown> {
  const at = (i: number): number => squad[i] as number;
  return {
    formation: '4-4-2',
    starters: [at(0), at(2), at(3), at(4), at(5), at(7), at(8), at(9), at(10), at(12), at(13)],
    bench: [at(1), at(6), at(11), at(14)],
    captainId: at(12),
    viceId: at(7),
    confirm: true,
    ...over,
  };
}

let nextFixtureApiId = 1;

/** A fixture in a matchday. Defaults to a finished game (FT). */
export function seedFixture(ctx: TestContext, matchdayId: number, status = 'FT'): number {
  const apiId = nextFixtureApiId++;
  return ctx.database.db
    .insert(fixtures)
    .values({
      apiId,
      matchdayId,
      homeClub: 'Home FC',
      awayClub: 'Away FC',
      homeTeamApiId: apiId * 2,
      awayTeamApiId: apiId * 2 + 1,
      kickoff: new Date(Date.now() - 3 * HOUR_MS),
      status,
    })
    .returning({ id: fixtures.id })
    .get().id;
}

export type StatsOverride = Partial<Omit<typeof playerStats.$inferInsert, 'playerId' | 'fixtureId'>>;

/** One player's stats for a fixture: 90 minutes and nothing else, unless overridden. */
export function seedStats(ctx: TestContext, fixtureId: number, playerId: number, over: StatsOverride = {}): void {
  ctx.database.db
    .insert(playerStats)
    .values({ playerId, fixtureId, minutes: 90, ...over })
    .run();
}
