import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { fixtures, matchdays, playerInjuries, players } from '../../db/schema';
import type { InjurySource } from '../../integrations/apifootball/client';
import type { InjuryItem } from '../../integrations/apifootball/schemas';
import { createTestContext, type TestContext } from '../../test/helpers';
import { createLeagueAs, giveSquad, inHours, joinLeagueAs, registerUser, seedMatchday, seedPlayers, squadFromPool, type TestUser } from '../../test/seed';
import { EventHub, type ServerEvent } from '../events/hub';
import { checkInjuries, matchdaysDueForInjuryCheck, publishInjuryAlerts } from './service';

const options = { league: 2, season: 2026 };

let ctx: TestContext;
let alice: TestUser;
let bob: TestUser;
let leagueId: number;
let aliceSquad: number[];
let bobSquad: number[];

beforeEach(async () => {
  ctx = await createTestContext();
  const pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  leagueId = league.id;
  aliceSquad = squadFromPool(pool, 0);
  bobSquad = squadFromPool(pool, 1);
  giveSquad(ctx, leagueId, alice.id, aliceSquad);
  giveSquad(ctx, leagueId, bob.id, bobSquad);
});

afterEach(async () => {
  await ctx.close();
});

const db = () => ctx.database.db;

/** A matchday starting `hours` from now with one fixture at that time. */
function matchdayIn(hours: number, sortOrder = 1): { id: number; kickoff: Date } {
  const kickoff = inHours(hours);
  const id = seedMatchday(ctx, { sortOrder, lockAt: kickoff });
  db()
    .insert(fixtures)
    .values({
      apiId: 9000 + sortOrder,
      matchdayId: id,
      homeClub: 'A',
      awayClub: 'B',
      homeTeamApiId: 1,
      awayTeamApiId: 2,
      kickoff,
      status: 'NS',
    })
    .run();
  return { id, kickoff };
}

const getMatchday = (id: number) => db().select().from(matchdays).where(eq(matchdays.id, id)).get()!;

function nameAndClub(playerId: number): { name: string; club: string } {
  return db().select({ name: players.name, club: players.club }).from(players).where(eq(players.id, playerId)).get()!;
}

function injury(playerId: number, at: Date, over: { type?: string | null; reason?: string | null } = {}): InjuryItem {
  const { name, club } = nameAndClub(playerId);
  return {
    player: { id: 777_000 + playerId, name, type: over.type === undefined ? 'Missing Fixture' : over.type, reason: over.reason === undefined ? 'Knee Injury' : over.reason },
    team: { id: 1, name: club },
    fixture: { id: 5, date: at.toISOString() },
  };
}

const sourceOf = (items: InjuryItem[]): InjurySource => ({ getInjuries: vi.fn(async () => items) });

describe('matchdaysDueForInjuryCheck', () => {
  it('returns a matchday in its last 24 hours before kickoff', () => {
    const { id } = matchdayIn(20);

    expect(matchdaysDueForInjuryCheck(db(), new Date()).map((m) => m.id)).toEqual([id]);
  });

  it('waits until 24 hours before the first kickoff', () => {
    matchdayIn(30);

    expect(matchdaysDueForInjuryCheck(db(), new Date())).toEqual([]);
  });

  it('skips a matchday that has already locked', () => {
    matchdayIn(-1);

    expect(matchdaysDueForInjuryCheck(db(), new Date())).toEqual([]);
  });

  it('skips a matchday that was already checked', async () => {
    const { id } = matchdayIn(20);
    await checkInjuries(db(), sourceOf([]), getMatchday(id), options, new Date());

    expect(matchdaysDueForInjuryCheck(db(), new Date())).toEqual([]);
  });
});

describe('checkInjuries', () => {
  it('stores an injured player and alerts the manager who owns him', async () => {
    const { id, kickoff } = matchdayIn(20);
    const hurt = aliceSquad[7] as number;

    const result = await checkInjuries(db(), sourceOf([injury(hurt, kickoff)]), getMatchday(id), options, new Date());

    expect(result.injured).toBe(1);
    expect(result.alerts).toEqual([{ userId: alice.id, leagueId, players: [nameAndClub(hurt).name] }]);
    expect(db().select().from(playerInjuries).where(eq(playerInjuries.matchdayId, id)).all()).toMatchObject([
      { playerId: hurt, type: 'Missing Fixture', reason: 'Knee Injury' },
    ]);
    expect(getMatchday(id).injuriesCheckedAt).not.toBeNull();
  });

  it('groups several injured players of one manager into one alert', async () => {
    const { id, kickoff } = matchdayIn(20);
    const [one, two] = [aliceSquad[2] as number, aliceSquad[9] as number];

    const { alerts } = await checkInjuries(db(), sourceOf([injury(one, kickoff), injury(two, kickoff)]), getMatchday(id), options, new Date());

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.players).toHaveLength(2);
  });

  it('stores an injured player nobody owns but alerts no one', async () => {
    const { id, kickoff } = matchdayIn(20);
    const owned = new Set([...aliceSquad, ...bobSquad]);
    const unowned = db().select({ id: players.id }).from(players).all().map((p) => p.id).find((pid) => !owned.has(pid)) as number;

    const result = await checkInjuries(db(), sourceOf([injury(unowned, kickoff)]), getMatchday(id), options, new Date());

    expect(result).toEqual({ injured: 1, alerts: [] });
  });

  it('ignores injuries for fixtures far from this matchday', async () => {
    const { id } = matchdayIn(20);

    const result = await checkInjuries(db(), sourceOf([injury(aliceSquad[7] as number, inHours(24 * 7))]), getMatchday(id), options, new Date());

    expect(result.injured).toBe(0);
  });

  it('ignores players we do not have', async () => {
    const { id, kickoff } = matchdayIn(20);
    const stranger: InjuryItem = {
      player: { id: 1, name: 'Nobody Known', type: 'Missing Fixture', reason: 'Illness' },
      team: { id: 1, name: 'Nowhere FC' },
      fixture: { id: 5, date: kickoff.toISOString() },
    };

    expect((await checkInjuries(db(), sourceOf([stranger]), getMatchday(id), options, new Date())).injured).toBe(0);
  });

  it('leaves the matchday unchecked when the fetch fails, so it is tried again', async () => {
    const { id } = matchdayIn(20);
    const failing: InjurySource = { getInjuries: vi.fn(async () => Promise.reject(new Error('offline'))) };

    await expect(checkInjuries(db(), failing, getMatchday(id), options, new Date())).rejects.toThrow('offline');

    expect(getMatchday(id).injuriesCheckedAt).toBeNull();
    expect(matchdaysDueForInjuryCheck(db(), new Date()).map((m) => m.id)).toEqual([id]);
  });

  it('shows the injury on the squad screen with the reason, falling back to the type', async () => {
    const { id, kickoff } = matchdayIn(20);
    const [withReason, withTypeOnly] = [aliceSquad[7] as number, aliceSquad[8] as number];
    await checkInjuries(
      db(),
      sourceOf([injury(withReason, kickoff), injury(withTypeOnly, kickoff, { reason: null, type: 'Questionable' })]),
      getMatchday(id),
      options,
      new Date(),
    );

    const res = await ctx.app.inject({ method: 'GET', url: `/api/leagues/${leagueId}/squads`, headers: { cookie: alice.cookie } });
    const body = res.json() as { squads: Array<{ userId: number; players: Array<{ id: number; injury: string | null }> }> };
    const mine = body.squads.find((s) => s.userId === alice.id)!;

    expect(mine.players.find((p) => p.id === withReason)?.injury).toBe('Knee Injury');
    expect(mine.players.find((p) => p.id === withTypeOnly)?.injury).toBe('Questionable');
    expect(mine.players.filter((p) => p.injury === null)).toHaveLength(13);
  });
});

describe('publishInjuryAlerts', () => {
  it('sends each manager only their own alert', () => {
    const hub = new EventHub();
    const toAlice: ServerEvent[] = [];
    const toBob: ServerEvent[] = [];
    hub.subscribe(1, (event) => toAlice.push(event));
    hub.subscribe(2, (event) => toBob.push(event));

    publishInjuryAlerts(hub, [{ userId: 1, leagueId: 7, players: ['A Player'] }]);

    expect(toAlice).toEqual([{ type: 'player_injured', leagueId: 7, players: ['A Player'] }]);
    expect(toBob).toEqual([]);
  });
});
