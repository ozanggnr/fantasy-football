import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { matchdays } from '../../db/schema';
import { createTestContext, type TestContext } from '../../test/helpers';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  joinLeagueAs,
  lineup442Payload,
  registerUser,
  seedMatchday,
  seedPlayers,
  squadFromPool,
  type TestUser,
} from '../../test/seed';
import { freezeLineups } from './freeze';
import { findConfirmedLineup, resolveLineup } from './service';

let ctx: TestContext;
let alice: TestUser;
let bob: TestUser;
let leagueId: number;
let squad: number[];
let first: number;
let second: number;

beforeEach(async () => {
  ctx = await createTestContext();
  const pool = seedPlayers(ctx);
  alice = await registerUser(ctx, 'alice');
  bob = await registerUser(ctx, 'bob');
  const league = await createLeagueAs(ctx, alice, 'Alice FC');
  await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
  leagueId = league.id;
  squad = squadFromPool(pool, 0);
  giveSquad(ctx, leagueId, alice.id, squad);
  giveSquad(ctx, leagueId, bob.id, squadFromPool(pool, 1));
  first = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
});

afterEach(async () => {
  await ctx.close();
});

const save = (user: TestUser, payload: object) =>
  ctx.app.inject({ method: 'PUT', url: `/api/leagues/${leagueId}/lineup`, headers: { cookie: user.cookie }, payload });

/** Matchday 1 is over and matchday 2 is open. */
function advance(): void {
  ctx.database.db.update(matchdays).set({ status: 'finished', lockAt: inHours(-48) }).where(eq(matchdays.id, first)).run();
  second = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });
}

const lineupRows = (matchdayId: number): number =>
  (ctx.database.sqlite.prepare('SELECT COUNT(*) AS n FROM lineups WHERE matchday_id = ?').get(matchdayId) as { n: number }).n;

describe('freezeLineups', () => {
  it('turns the carried lineup into the matchday lineup, keeping its confirmation time', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    const confirmedAt = (
      ctx.database.sqlite.prepare('SELECT confirmed_at AS c FROM lineups WHERE matchday_id = ?').get(first) as { c: number }
    ).c;

    expect(freezeLineups(ctx.database.db, second, new Date())).toBe(1);

    const frozen = findConfirmedLineup(ctx.database.db, leagueId, alice.id, second);
    expect(frozen?.formation).toBe('4-4-2');
    expect(frozen?.starters).toHaveLength(11);
    expect(frozen?.bench).toHaveLength(4);
    const stored = ctx.database.sqlite.prepare('SELECT confirmed_at AS c FROM lineups WHERE matchday_id = ?').get(second) as { c: number };
    expect(stored.c).toBe(confirmedAt);
  });

  it('leaves a manager who never confirmed anything without a lineup', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    freezeLineups(ctx.database.db, second, new Date());
    expect(findConfirmedLineup(ctx.database.db, leagueId, bob.id, second)).toBeNull();
  });

  it('does not touch a lineup the manager confirmed for the matchday', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    const s = (i: number) => squad[i] as number;
    await save(
      alice,
      lineup442Payload(squad, {
        formation: '4-2-3-1',
        starters: [s(0), s(2), s(3), s(4), s(5), s(7), s(8), s(9), s(10), s(11), s(12)],
        bench: [s(1), s(6), s(13), s(14)],
      }),
    );

    expect(freezeLineups(ctx.database.db, second, new Date())).toBe(0);
    expect(findConfirmedLineup(ctx.database.db, leagueId, alice.id, second)?.formation).toBe('4-2-3-1');
  });

  it('replaces an unconfirmed draft with the carried lineup, because drafts never score', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    await save(alice, lineup442Payload(squad, { confirm: false }));
    expect(lineupRows(second)).toBe(1);
    expect(findConfirmedLineup(ctx.database.db, leagueId, alice.id, second)).toBeNull();

    freezeLineups(ctx.database.db, second, new Date());

    expect(lineupRows(second)).toBe(1);
    expect(findConfirmedLineup(ctx.database.db, leagueId, alice.id, second)).not.toBeNull();
  });

  it('keeps a draft when there is nothing to carry', async () => {
    await save(alice, lineup442Payload(squad, { confirm: false }));
    freezeLineups(ctx.database.db, first, new Date());
    expect(lineupRows(first)).toBe(1);
    expect(findConfirmedLineup(ctx.database.db, leagueId, alice.id, first)).toBeNull();
  });

  it('skips a carried lineup naming a player the manager no longer owns', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    ctx.database.sqlite.prepare('DELETE FROM squad_players WHERE league_id = ? AND player_id = ?').run(leagueId, squad[2]);
    expect(freezeLineups(ctx.database.db, second, new Date())).toBe(0);
    expect(lineupRows(second)).toBe(0);
  });

  it('is idempotent', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    freezeLineups(ctx.database.db, second, new Date());
    expect(freezeLineups(ctx.database.db, second, new Date())).toBe(0);
    expect(lineupRows(second)).toBe(1);
  });

  it('keeps the matchday lineup stable when the manager loses a player afterwards', async () => {
    await save(alice, lineup442Payload(squad));
    advance();
    freezeLineups(ctx.database.db, second, new Date());
    ctx.database.sqlite.prepare('DELETE FROM squad_players WHERE league_id = ? AND player_id = ?').run(leagueId, squad[2]);

    expect(findConfirmedLineup(ctx.database.db, leagueId, alice.id, second)?.starters).toHaveLength(11);
    expect(resolveLineup(ctx.database.db, leagueId, alice.id, second)).toBeNull(); // the ownership-aware view still refuses it
  });

  it('answers 0 for an unknown matchday', () => {
    expect(freezeLineups(ctx.database.db, 9999, new Date())).toBe(0);
  });
});
