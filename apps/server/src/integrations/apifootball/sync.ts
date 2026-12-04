import { and, eq, gt, inArray, lt, notExists, sql } from 'drizzle-orm';
import { LOCK_MINUTES_BEFORE_KICKOFF, defaultPrice, playerPhotoUrl, seasonLabel, type Position } from '@ffp/shared';
import { matchPlayer, sameClub, type LocalPlayer } from '../matching';
import type { Db } from '../../db/client';
import { fixtures, matchdays, playerStats, players } from '../../db/schema';
import { notFound } from '../../lib/errors';
import { ApiFootballError, type ApiErrorKind, type ApiFootballSource } from './client';
import { FINAL_STATUS_LIST, deriveMatchdayStatus, groupIntoMatchdays } from './matchdays';
import { mapFixtureStats, mapPosition } from './mappers';

export interface SyncOptions {
  league: number;
  season: number;
  now?: Date;
  /** Player sync only: leave clubs that already have players alone (no request, no repricing). */
  skipKnownClubs?: boolean;
}

/** Errors that mean "stop for now, keep what we have" rather than "something is broken". */
const LIMIT_KINDS: ReadonlySet<ApiErrorKind> = new Set(['budget', 'daily_limit', 'rate_limit']);

const MS_PER_MINUTE = 60_000;

/**
 * Pull the league's fixtures and rebuild matchdays from them. Idempotent: matchdays are keyed by
 * (season, round) and fixtures by API id, so a re-run updates kickoff times, scores and lock times in place.
 */
export async function syncFixtures(
  db: Db,
  source: ApiFootballSource,
  options: SyncOptions,
): Promise<{ matchdays: number; fixtures: number }> {
  const now = options.now ?? new Date();
  const items = (await source.getFixtures({ league: options.league, season: options.season })).filter(
    (item) => !Number.isNaN(new Date(item.fixture.date).getTime()),
  );
  const groups = groupIntoMatchdays(
    items.map((item) => ({ apiId: item.fixture.id, round: item.league.round, kickoff: new Date(item.fixture.date) })),
  );
  const itemByApiId = new Map(items.map((item) => [item.fixture.id, item]));
  const season = seasonLabel(options.season);

  db.transaction(
    (tx) => {
      const legacyFixtures = tx.select().from(fixtures).where(lt(fixtures.apiId, 0)).all();
      for (const group of groups) {
        const lockAt = new Date(group.firstKickoff.getTime() - LOCK_MINUTES_BEFORE_KICKOFF * MS_PER_MINUTE);
        const matchday = tx
          .insert(matchdays)
          .values({ season, round: group.round, sortOrder: group.sortOrder, firstKickoff: group.firstKickoff, lockAt })
          .onConflictDoUpdate({
            target: [matchdays.season, matchdays.round],
            set: { sortOrder: group.sortOrder, firstKickoff: group.firstKickoff, lockAt },
          })
          .returning({ id: matchdays.id })
          .get();

        for (const apiId of group.fixtureApiIds) {
          const item = itemByApiId.get(apiId);
          if (!item) continue;
          const fields = {
            matchdayId: matchday.id,
            homeClub: item.teams.home.name,
            awayClub: item.teams.away.name,
            homeTeamApiId: item.teams.home.id,
            awayTeamApiId: item.teams.away.id,
            kickoff: new Date(item.fixture.date),
            status: item.fixture.status.short,
            homeGoals: item.goals.home,
            awayGoals: item.goals.away,
          };
          if (apiId > 0) adoptLegacyFixture(tx, legacyFixtures, apiId, fields);
          tx.insert(fixtures)
            .values({ apiId, ...fields })
            .onConflictDoUpdate({ target: fixtures.apiId, set: fields })
            .run();
        }
      }
    },
    { behavior: 'immediate' },
  );

  refreshMatchdayStatuses(db, now);
  return { matchdays: groups.length, fixtures: items.length };
}

/** Two spellings of one match start within this long of each other (providers round or shift kickoffs). */
const SAME_MATCH_WINDOW_MS = 6 * 60 * MS_PER_MINUTE;

/**
 * A fixture stored under a football-data.org id is the same match as an API-Football one with the same teams and
 * kickoff. Re-key it so its row (scores, stats) carries over instead of a second copy being added.
 */
function adoptLegacyFixture(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  legacy: Array<typeof fixtures.$inferSelect>,
  apiId: number,
  fields: { homeClub: string; awayClub: string; kickoff: Date },
): void {
  if (tx.select({ id: fixtures.id }).from(fixtures).where(eq(fixtures.apiId, apiId)).get()) return;
  const match = legacy.find(
    (row) =>
      Math.abs(row.kickoff.getTime() - fields.kickoff.getTime()) <= SAME_MATCH_WINDOW_MS &&
      sameClub(row.homeClub, fields.homeClub) &&
      sameClub(row.awayClub, fields.awayClub),
  );
  if (!match) return;
  tx.update(fixtures).set({ apiId }).where(eq(fixtures.id, match.id)).run();
  legacy.splice(legacy.indexOf(match), 1);
}

/** Recompute every matchday's status from the clock and its fixtures' statuses. No API calls. */
export function refreshMatchdayStatuses(db: Db, now: Date): void {
  const statusesByMatchday = new Map<number, string[]>();
  for (const { matchdayId, status } of db
    .select({ matchdayId: fixtures.matchdayId, status: fixtures.status })
    .from(fixtures)
    .all()) {
    statusesByMatchday.set(matchdayId, [...(statusesByMatchday.get(matchdayId) ?? []), status]);
  }

  for (const matchday of db.select().from(matchdays).all()) {
    const status = deriveMatchdayStatus(
      {
        firstKickoff: matchday.firstKickoff,
        lockAt: matchday.lockAt,
        fixtureStatuses: statusesByMatchday.get(matchday.id) ?? [],
      },
      now,
    );
    if (status !== matchday.status) {
      db.update(matchdays).set({ status }).where(eq(matchdays.id, matchday.id)).run();
    }
  }
}

/**
 * Pull every club's squad (one request per club) and upsert players.
 * Out of budget part-way: keep the clubs already done and report `incomplete`.
 */
export async function syncPlayers(
  db: Db,
  source: ApiFootballSource,
  options: SyncOptions,
): Promise<{ teams: number; players: number; incomplete: boolean }> {
  const teams = await source.getTeams({ league: options.league, season: options.season });
  // A club counts as synced only by this source's own ids: after switching providers, clubs stored under the
  // other one are fetched again (and their players adopted, see adoptLegacyPlayer).
  const ownsNegativeIds = source.idSpace === 'football-data';
  const knownClubs = options.skipKnownClubs
    ? new Set(
        db
          .selectDistinct({ club: players.club })
          .from(players)
          .where(ownsNegativeIds ? lt(players.apiId, 0) : gt(players.apiId, 0))
          .all()
          .map((row) => row.club),
      )
    : new Set<string>();
  let teamCount = 0;
  let playerCount = 0;

  for (const { team } of teams) {
    if (knownClubs.has(team.name)) continue;
    let squad;
    try {
      squad = await source.getSquad(team.id);
    } catch (error: unknown) {
      if (error instanceof ApiFootballError && LIMIT_KINDS.has(error.kind)) {
        return { teams: teamCount, players: playerCount, incomplete: true };
      }
      throw error;
    }
    if (!squad) continue;

    const upserted = upsertSquad(db, squad);
    teamCount += 1;
    playerCount += upserted;
  }
  return { teams: teamCount, players: playerCount, incomplete: false };
}

function upsertSquad(db: Db, squad: NonNullable<Awaited<ReturnType<ApiFootballSource['getSquad']>>>): number {
  return db.transaction((tx) => {
    let count = 0;
    // Players stored from football-data.org (negative ids) that an API-Football squad may now claim.
    const legacy: LocalPlayer[] = tx
      .select({ id: players.id, apiId: players.apiId, name: players.name, club: players.club })
      .from(players)
      .where(lt(players.apiId, 0))
      .all();
    for (const entry of squad.players) {
      const position = mapPosition(entry.position);
      if (!position) continue;
      const fields = {
        name: entry.name,
        club: squad.team.name,
        position,
        // Ids from other sources are negative and have no API-Football picture; the app shows initials instead.
        photoUrl: entry.photo ?? (entry.id > 0 ? playerPhotoUrl(null, entry.id) : null),
        shirtNumber: entry.number ?? null,
        price: defaultPrice(position, squad.team.name),
        active: true,
      };
      const adopted = entry.id > 0 ? adoptLegacyPlayer(tx, legacy, entry, squad.team.name, fields) : false;
      if (adopted) {
        count += 1;
        continue;
      }
      tx.insert(players)
        .values({ apiId: entry.id, ...fields })
        .onConflictDoUpdate({ target: players.apiId, set: { ...fields, updatedAt: new Date() } })
        .run();
      count += 1;
    }
    return count;
  });
}

/**
 * Re-key a player stored under a football-data.org id to his API-Football id, keeping his row (squads, lineups,
 * stats and trades point at it) and his price. Returns false when the player is new or already stored.
 */
function adoptLegacyPlayer(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  legacy: LocalPlayer[],
  entry: { id: number; name: string },
  club: string,
  fields: { name: string; club: string; photoUrl: string | null; shirtNumber: number | null; position: Position },
): boolean {
  const alreadyStored = tx.select({ id: players.id }).from(players).where(eq(players.apiId, entry.id)).get();
  if (alreadyStored) return false;
  const match = matchPlayer({ name: entry.name, club }, legacy);
  if (!match) return false;
  const { photoUrl, shirtNumber, position, name } = fields;
  tx.update(players)
    .set({ apiId: entry.id, name, club, photoUrl, shirtNumber, position, active: true, updatedAt: new Date() })
    .where(eq(players.id, match.id))
    .run();
  legacy.splice(legacy.indexOf(match), 1);
  return true;
}

/**
 * Pull one fixture's player stats. A re-sync refreshes the numbers but keeps `override_points`
 * and hand-entered own goals (the API has no own-goal field).
 */
export async function syncFixtureStats(
  db: Db,
  source: ApiFootballSource,
  fixtureId: number,
): Promise<{ upserted: number; skippedUnknown: number }> {
  const fixture = db.select().from(fixtures).where(eq(fixtures.id, fixtureId)).get();
  if (!fixture) throw notFound('fixture_not_found', 'Fixture not found');

  const teams = await source.getFixturePlayers(fixture.apiId);
  const mapped = mapFixtureStats(
    {
      homeTeamId: fixture.homeTeamApiId,
      awayTeamId: fixture.awayTeamApiId,
      homeGoals: fixture.homeGoals,
      awayGoals: fixture.awayGoals,
    },
    teams,
  );

  const known =
    mapped.length === 0
      ? []
      : db
          .select({ id: players.id, apiId: players.apiId })
          .from(players)
          .where(inArray(players.apiId, mapped.map((m) => m.playerApiId)))
          .all();
  const playerIdByApiId = new Map(known.map((p) => [p.apiId, p.id]));

  let upserted = 0;
  let skippedUnknown = 0;
  db.transaction(
    (tx) => {
      for (const { playerApiId, ownGoals, ...stat } of mapped) {
        const playerId = playerIdByApiId.get(playerApiId);
        if (playerId === undefined) {
          skippedUnknown += 1;
          continue;
        }
        tx.insert(playerStats)
          .values({ playerId, fixtureId, ownGoals, ...stat })
          .onConflictDoUpdate({
            target: [playerStats.playerId, playerStats.fixtureId],
            set: { ...stat, updatedAt: new Date() },
          })
          .run();
        upserted += 1;
      }
    },
    { behavior: 'immediate' },
  );
  return { upserted, skippedUnknown };
}

/** Final fixtures that have no stats rows yet. */
export function fixturesNeedingStats(db: Db): Array<{ id: number; apiId: number }> {
  return db
    .select({ id: fixtures.id, apiId: fixtures.apiId })
    .from(fixtures)
    .where(
      and(
        inArray(fixtures.status, [...FINAL_STATUS_LIST]),
        notExists(db.select({ one: sql`1` }).from(playerStats).where(eq(playerStats.fixtureId, fixtures.id))),
      ),
    )
    .orderBy(fixtures.kickoff)
    .all();
}
