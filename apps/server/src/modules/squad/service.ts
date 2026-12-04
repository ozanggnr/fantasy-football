import { and, asc, count, eq, sql, type SQL } from 'drizzle-orm';
import { SQUAD_QUOTA, SQUAD_SIZE, STARTING_BUDGET, countPositions, squadCost, type Position, type PositionCounts } from '@ffp/shared';
import type { Db } from '../../db/client';
import { leagueMembers, players, squadPlayers } from '../../db/schema';
import { conflict, notFound } from '../../lib/errors';
import { isTriggerAbort, isUniqueViolation } from '../../lib/sqlite-errors';
import type { Tx } from '../../lib/tx';
import type { MemberContext } from '../leagues/membership';
import { currentMatchday, isLocked } from '../matchdays/current';
import { assertWithinLimits } from './limits';

type Reader = Pick<Db, 'select'>;

export interface SquadPlayerView {
  id: number;
  name: string;
  club: string;
  position: Position;
  photoUrl: string | null;
  /** Shirt number at his club, when known. */
  number: number | null;
  /** Tenths of a million. */
  price: number;
  active: boolean;
  /** Why he is doubtful for the next unfinished matchday ("Knee Injury", "Questionable"), or null when fit. */
  injury: string | null;
}

export interface SquadView {
  userId: number;
  teamName: string;
  color: string;
  counts: PositionCounts;
  /** Starting budget, what the squad cost, and what is left (all tenths of a million). */
  budget: number;
  spent: number;
  remaining: number;
  players: SquadPlayerView[];
}

export interface PlayerListItem extends SquadPlayerView {
  owner: { userId: number; teamName: string } | null;
}

export interface PlayerFilters {
  position?: Position;
  club?: string;
  q?: string;
  availability: 'all' | 'free' | 'owned';
  limit: number;
  offset: number;
}

export const playerColumns = {
  id: players.id,
  name: players.name,
  club: players.club,
  position: players.position,
  photoUrl: players.photoUrl,
  number: players.shirtNumber,
  price: players.price,
  active: players.active,
  injury: sql<string | null>`(
    SELECT COALESCE(NULLIF(pi.reason, ''), NULLIF(pi.type, ''), 'Injured')
    FROM player_injuries pi
    JOIN matchdays md ON md.id = pi.matchday_id
    WHERE pi.player_id = ${players.id} AND md.status != 'finished'
    ORDER BY md.sort_order
    LIMIT 1
  )`,
};

const POSITION_ORDER = sql`CASE ${players.position} WHEN 'GK' THEN 0 WHEN 'DEF' THEN 1 WHEN 'MID' THEN 2 ELSE 3 END`;

/** One manager's squad, goalkeepers first. */
export function getSquad(db: Reader, leagueId: number, userId: number): SquadPlayerView[] {
  return db
    .select(playerColumns)
    .from(squadPlayers)
    .innerJoin(players, eq(players.id, squadPlayers.playerId))
    .where(and(eq(squadPlayers.leagueId, leagueId), eq(squadPlayers.userId, userId)))
    .orderBy(POSITION_ORDER, asc(players.name), asc(players.id))
    .all();
}

/** Every manager's squad in the league, in join order. */
export function listSquads(db: Reader, leagueId: number): SquadView[] {
  const members = db
    .select({ userId: leagueMembers.userId, teamName: leagueMembers.teamName, color: leagueMembers.color })
    .from(leagueMembers)
    .where(eq(leagueMembers.leagueId, leagueId))
    .orderBy(asc(leagueMembers.joinedAt))
    .all();
  return members.map((member) => {
    const squad = getSquad(db, leagueId, member.userId);
    const spent = squadCost(squad);
    return {
      ...member,
      counts: countPositions(squad.map((p) => p.position)),
      budget: STARTING_BUDGET,
      spent,
      remaining: STARTING_BUDGET - spent,
      players: squad,
    };
  });
}

/**
 * Take a free player. Everything is checked and written in one IMMEDIATE transaction, so two managers
 * cannot both get the same player; the (league_id, player_id) primary key is the backstop.
 */
export function pickPlayer(db: Db, member: MemberContext, playerId: number, now: Date): SquadPlayerView[] {
  return db.transaction(
    (tx) => {
      if (isLocked(currentMatchday(tx, member.season), now)) {
        throw conflict('matchday_locked', 'The matchday is locked. Picks reopen after the last match');
      }
      assertPickable(tx, member, playerId);
      insertPick(tx, member, playerId);
      return getSquad(tx, member.leagueId, member.userId);
    },
    { behavior: 'immediate' },
  );
}

function assertPickable(tx: Tx, member: MemberContext, playerId: number): void {
  const player = tx.select(playerColumns).from(players).where(eq(players.id, playerId)).get();
  if (!player) throw notFound('player_not_found', 'Player not found');
  if (!player.active) throw conflict('player_unavailable', 'That player is no longer in the competition');

  const owner = tx
    .select({ userId: squadPlayers.userId })
    .from(squadPlayers)
    .where(and(eq(squadPlayers.leagueId, member.leagueId), eq(squadPlayers.playerId, playerId)))
    .get();
  if (owner?.userId === member.userId) throw conflict('already_owned', 'You already have this player');
  if (owner) throw conflict('player_taken', 'Another manager already has this player');

  const owned = getSquad(tx, member.leagueId, member.userId);
  if (owned.length >= SQUAD_SIZE) throw conflict('squad_full', `Your squad already has ${SQUAD_SIZE} players`);
  const have = countPositions(owned.map((p) => p.position))[player.position];
  if (have >= SQUAD_QUOTA[player.position]) {
    throw conflict('position_full', `You already have ${SQUAD_QUOTA[player.position]} ${player.position} players`);
  }
  assertWithinLimits([...owned, player], owned);
}

function insertPick(tx: Tx, member: MemberContext, playerId: number): void {
  try {
    tx.insert(squadPlayers)
      .values({ leagueId: member.leagueId, userId: member.userId, playerId, acquiredVia: 'pick' })
      .run();
  } catch (error: unknown) {
    if (isUniqueViolation(error)) throw conflict('player_taken', 'Another manager already has this player');
    if (isTriggerAbort(error, 'squad_full')) throw conflict('squad_full', `Your squad already has ${SQUAD_SIZE} players`);
    throw error;
  }
}

function filterConditions(filters: PlayerFilters): SQL[] {
  const conditions: SQL[] = [eq(players.active, true)];
  if (filters.position) conditions.push(eq(players.position, filters.position));
  if (filters.club) conditions.push(eq(players.club, filters.club));
  // instr, not LIKE: a search for "50%" or "_" must match literally.
  if (filters.q) conditions.push(sql`instr(lower(${players.name}), lower(${filters.q})) > 0`);
  if (filters.availability === 'free') conditions.push(sql`${squadPlayers.userId} IS NULL`);
  if (filters.availability === 'owned') conditions.push(sql`${squadPlayers.userId} IS NOT NULL`);
  return conditions;
}

/** Player market for one league: every active player with the manager who owns them, if any. */
export function listPlayers(db: Reader, leagueId: number, filters: PlayerFilters): { players: PlayerListItem[]; total: number } {
  const where = and(...filterConditions(filters));
  const ownedBy = and(eq(squadPlayers.playerId, players.id), eq(squadPlayers.leagueId, leagueId));
  const memberJoin = and(eq(leagueMembers.leagueId, squadPlayers.leagueId), eq(leagueMembers.userId, squadPlayers.userId));

  const rows = db
    .select({ ...playerColumns, ownerUserId: squadPlayers.userId, ownerTeamName: leagueMembers.teamName })
    .from(players)
    .leftJoin(squadPlayers, ownedBy)
    .leftJoin(leagueMembers, memberJoin)
    .where(where)
    .orderBy(POSITION_ORDER, asc(players.name), asc(players.id))
    .limit(filters.limit)
    .offset(filters.offset)
    .all();

  const total =
    db.select({ n: count() }).from(players).leftJoin(squadPlayers, ownedBy).where(where).get()?.n ?? 0;

  return {
    total,
    players: rows.map(({ ownerUserId, ownerTeamName, ...player }) => ({
      ...player,
      owner: ownerUserId === null || ownerTeamName === null ? null : { userId: ownerUserId, teamName: ownerTeamName },
    })),
  };
}
