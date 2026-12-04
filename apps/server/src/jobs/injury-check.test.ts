import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { fixtures, players } from '../db/schema';
import type { InjurySource } from '../integrations/apifootball/client';
import type { InjuryItem } from '../integrations/apifootball/schemas';
import { EventHub, type ServerEvent } from '../modules/events/hub';
import { createTestContext, type TestContext } from '../test/helpers';
import { createLeagueAs, giveSquad, inHours, registerUser, seedMatchday, seedPlayers, squadFromPool, type TestUser } from '../test/seed';
import { INJURY_RETRY_AFTER_MS, createInjuryJob } from './injury-check';

let ctx: TestContext;
let alice: TestUser;
let leagueId: number;
let squad: number[];
let kickoff: Date;
const logger = { info: vi.fn(), error: vi.fn() };

beforeEach(async () => {
  logger.info.mockClear();
  logger.error.mockClear();
  ctx = await createTestContext();
  const pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  leagueId = league.id;
  squad = squadFromPool(pool, 0);
  giveSquad(ctx, leagueId, alice.id, squad);
  kickoff = inHours(20);
  const matchdayId = seedMatchday(ctx, { sortOrder: 1, lockAt: kickoff });
  ctx.database.db
    .insert(fixtures)
    .values({ apiId: 1, matchdayId, homeClub: 'A', awayClub: 'B', homeTeamApiId: 1, awayTeamApiId: 2, kickoff, status: 'NS' })
    .run();
});

afterEach(async () => {
  await ctx.close();
});

function injuredItem(playerId: number): InjuryItem {
  const row = ctx.database.db.select({ name: players.name, club: players.club }).from(players).where(eq(players.id, playerId)).get()!;
  return { player: { id: 1, name: row.name, type: 'Missing Fixture', reason: 'Hamstring' }, team: { id: 1, name: row.club }, fixture: { id: 1, date: kickoff.toISOString() } };
}

describe('createInjuryJob', () => {
  it('alerts a connected manager once, a day before the first kickoff', async () => {
    const hub = new EventHub();
    const received: ServerEvent[] = [];
    hub.subscribe(alice.id, (event) => received.push(event));
    const source: InjurySource = { getInjuries: vi.fn(async () => [injuredItem(squad[7] as number)]) };
    const job = createInjuryJob({ db: ctx.database.db, source, hub, league: 2, season: 2026, logger });

    await job();
    await job();

    expect(source.getInjuries).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ type: 'player_injured', leagueId });
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ injured: 1, alerted: 1 }), 'checked injuries');
  });

  it('does nothing before the 24-hour mark', async () => {
    const source: InjurySource = { getInjuries: vi.fn(async () => []) };
    const job = createInjuryJob({ db: ctx.database.db, source, hub: new EventHub(), league: 2, season: 2026, logger });

    await job(new Date(Date.now() - 6 * 60 * 60 * 1000));

    expect(source.getInjuries).not.toHaveBeenCalled();
  });

  it('logs a failed fetch instead of throwing, and waits before asking again', async () => {
    const source: InjurySource = { getInjuries: vi.fn(async () => Promise.reject(new Error('Free plans do not have access to this season'))) };
    const job = createInjuryJob({ db: ctx.database.db, source, hub: new EventHub(), league: 2, season: 2026, logger });
    const start = new Date();

    await expect(job(start)).resolves.toBeUndefined();
    await job(new Date(start.getTime() + 60_000));
    expect(source.getInjuries).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);

    await job(new Date(start.getTime() + INJURY_RETRY_AFTER_MS + 1_000));
    expect(source.getInjuries).toHaveBeenCalledTimes(2);
  });
});
