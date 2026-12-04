/**
 * SQLite schema (Drizzle). Decisions: docs/adr/0001-architecture.md, docs/adr/0002-data-model.md.
 * Invariants enforced by the DB, not only by services:
 *  - one owner per player per league     -> squad_players PK(league_id, player_id)
 *  - max managers per league             -> trigger league_members_max (see TRIGGERS_SQL)
 *  - max 15 players per squad            -> trigger squad_players_max
 *  - one lineup per manager per matchday -> lineups UNIQUE(league_id, user_id, matchday_id)
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { DEFAULT_FORMATION_ID, MAX_MANAGERS, MIN_MANAGERS, SQUAD_SIZE } from '@ffp/shared';

const now = (): Date => new Date();
const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now);

// ---------------------------------------------------------------- auth

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Stored lowercase; display name lives on league_members.team_name. */
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: createdAt(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 of the cookie token; raw token never stored. */
    id: text('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

// ---------------------------------------------------------------- leagues

export const leagues = sqliteTable(
  'leagues',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    inviteCode: text('invite_code').notNull().unique(),
    adminUserId: integer('admin_user_id').notNull().references(() => users.id),
    season: text('season').notNull(),
    maxManagers: integer('max_managers').notNull().default(MAX_MANAGERS),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'leagues_max_managers_range',
      sql`${t.maxManagers} BETWEEN ${sql.raw(String(MIN_MANAGERS))} AND ${sql.raw(String(MAX_MANAGERS))}`,
    ),
  ],
);

export const leagueMembers = sqliteTable(
  'league_members',
  {
    leagueId: integer('league_id').notNull().references(() => leagues.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    teamName: text('team_name').notNull(),
    /** Hex accent color for this manager in the UI. */
    color: text('color').notNull(),
    /** Preferred formation set on My Club; copied into each new lineup. */
    formation: text('formation').notNull().default(DEFAULT_FORMATION_ID),
    joinedAt: integer('joined_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.userId] }),
    uniqueIndex('league_members_team_name_uq').on(t.leagueId, t.teamName),
  ],
);

// ---------------------------------------------------------------- football data (API-Football)

export const players = sqliteTable(
  'players',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    apiId: integer('api_id').notNull().unique(),
    name: text('name').notNull(),
    club: text('club').notNull(),
    position: text('position', { enum: ['GK', 'DEF', 'MID', 'FWD'] }).notNull(),
    photoUrl: text('photo_url'),
    /** Squad number at his club; null when the API does not give one. */
    shirtNumber: integer('shirt_number'),
    /** Tenths of a million (75 = 7.5m). Set from a default table at first sync; an admin may change it. */
    price: integer('price').notNull().default(50),
    /** False when the player left the competition; owned inactive players stay in squads. */
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    index('players_position_idx').on(t.position),
    index('players_club_idx').on(t.club),
    check('players_position_ck', sql`${t.position} IN ('GK','DEF','MID','FWD')`),
  ],
);

export const matchdays = sqliteTable(
  'matchdays',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    season: text('season').notNull(),
    /** API-Football round label, e.g. "League Stage - 5". */
    round: text('round').notNull(),
    sortOrder: integer('sort_order').notNull(),
    firstKickoff: integer('first_kickoff', { mode: 'timestamp_ms' }).notNull(),
    /** firstKickoff - LOCK_MINUTES_BEFORE_KICKOFF; recomputed on fixture sync. */
    lockAt: integer('lock_at', { mode: 'timestamp_ms' }).notNull(),
    status: text('status', { enum: ['upcoming', 'locked', 'live', 'finished'] }).notNull().default('upcoming'),
    /** When the injury list for this matchday was fetched and managers alerted. Null: not yet. Checked once. */
    injuriesCheckedAt: integer('injuries_checked_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('matchdays_season_round_uq').on(t.season, t.round),
    index('matchdays_lock_idx').on(t.lockAt),
    check('matchdays_status_ck', sql`${t.status} IN ('upcoming','locked','live','finished')`),
  ],
);

/** Players reported injured or doubtful for a matchday, from the check made a day before it starts. */
export const playerInjuries = sqliteTable(
  'player_injuries',
  {
    playerId: integer('player_id').notNull().references(() => players.id),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    /** Provider wording, e.g. "Missing Fixture" or "Questionable". */
    type: text('type'),
    reason: text('reason'),
    detectedAt: integer('detected_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.matchdayId] }), index('player_injuries_matchday_idx').on(t.matchdayId)],
);

export const fixtures = sqliteTable(
  'fixtures',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    apiId: integer('api_id').notNull().unique(),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    homeClub: text('home_club').notNull(),
    awayClub: text('away_club').notNull(),
    /** API-Football team ids; the stats mapper uses them to tell which side a player's team is on. */
    homeTeamApiId: integer('home_team_api_id').notNull(),
    awayTeamApiId: integer('away_team_api_id').notNull(),
    kickoff: integer('kickoff', { mode: 'timestamp_ms' }).notNull(),
    /** API-Football short status: NS, 1H, HT, 2H, FT, AET, PEN, PST, CANC ... */
    status: text('status').notNull(),
    homeGoals: integer('home_goals'),
    awayGoals: integer('away_goals'),
  },
  (t) => [index('fixtures_matchday_idx').on(t.matchdayId)],
);

export const playerStats = sqliteTable(
  'player_stats',
  {
    playerId: integer('player_id').notNull().references(() => players.id),
    fixtureId: integer('fixture_id').notNull().references(() => fixtures.id),
    minutes: integer('minutes').notNull().default(0),
    goals: integer('goals').notNull().default(0),
    assists: integer('assists').notNull().default(0),
    cleanSheet: integer('clean_sheet', { mode: 'boolean' }).notNull().default(false),
    saves: integer('saves').notNull().default(0),
    penaltiesSaved: integer('penalties_saved').notNull().default(0),
    penaltiesMissed: integer('penalties_missed').notNull().default(0),
    yellowCards: integer('yellow_cards').notNull().default(0),
    redCards: integer('red_cards').notNull().default(0),
    ownGoals: integer('own_goals').notNull().default(0),
    goalsConceded: integer('goals_conceded').notNull().default(0),
    /** Admin override. When set, replaces computed points for this player in this fixture. */
    overridePoints: integer('override_points'),
    overrideByUserId: integer('override_by_user_id').references(() => users.id),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.fixtureId] }), index('player_stats_fixture_idx').on(t.fixtureId)],
);

// ---------------------------------------------------------------- squads & lineups

export const squadPlayers = sqliteTable(
  'squad_players',
  {
    leagueId: integer('league_id').notNull(),
    playerId: integer('player_id').notNull().references(() => players.id),
    userId: integer('user_id').notNull(),
    acquiredVia: text('acquired_via', { enum: ['pick', 'transfer', 'trade'] }).notNull(),
    acquiredAt: integer('acquired_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    /** THE ownership rule: a player has at most one owner in a league. */
    primaryKey({ columns: [t.leagueId, t.playerId] }),
    index('squad_players_owner_idx').on(t.leagueId, t.userId),
    foreignKey({
      columns: [t.leagueId, t.userId],
      foreignColumns: [leagueMembers.leagueId, leagueMembers.userId],
    }).onDelete('cascade'),
  ],
);

export const lineups = sqliteTable(
  'lineups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    leagueId: integer('league_id').notNull(),
    userId: integer('user_id').notNull(),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    formation: text('formation').notNull(),
    captainPlayerId: integer('captain_player_id').notNull().references(() => players.id),
    vicePlayerId: integer('vice_player_id').notNull().references(() => players.id),
    /** Null = draft. Only confirmed lineups count; at lock the last confirmed lineup carries over. */
    confirmedAt: integer('confirmed_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex('lineups_owner_matchday_uq').on(t.leagueId, t.userId, t.matchdayId),
    foreignKey({
      columns: [t.leagueId, t.userId],
      foreignColumns: [leagueMembers.leagueId, leagueMembers.userId],
    }).onDelete('cascade'),
    check('lineups_captain_ne_vice', sql`${t.captainPlayerId} <> ${t.vicePlayerId}`),
  ],
);

export const lineupPlayers = sqliteTable(
  'lineup_players',
  {
    lineupId: integer('lineup_id').notNull().references(() => lineups.id, { onDelete: 'cascade' }),
    playerId: integer('player_id').notNull().references(() => players.id),
    role: text('role', { enum: ['starter', 'bench'] }).notNull(),
    /** Starters: 0..10 pitch slot (GK = 0, then formation rows back to front). Bench: 1..4 = auto-sub priority. */
    slot: integer('slot').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lineupId, t.playerId] }),
    uniqueIndex('lineup_players_slot_uq').on(t.lineupId, t.role, t.slot),
    check('lineup_players_role_ck', sql`${t.role} IN ('starter','bench')`),
    check(
      'lineup_players_slot_ck',
      sql`(${t.role} = 'starter' AND ${t.slot} BETWEEN 0 AND 10) OR (${t.role} = 'bench' AND ${t.slot} BETWEEN 1 AND 4)`,
    ),
  ],
);

// ---------------------------------------------------------------- transfers & trades

export const transfers = sqliteTable(
  'transfers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    leagueId: integer('league_id').notNull(),
    userId: integer('user_id').notNull(),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    outPlayerId: integer('out_player_id').notNull().references(() => players.id),
    inPlayerId: integer('in_player_id').notNull().references(() => players.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('transfers_owner_matchday_idx').on(t.leagueId, t.userId, t.matchdayId),
    foreignKey({
      columns: [t.leagueId, t.userId],
      foreignColumns: [leagueMembers.leagueId, leagueMembers.userId],
    }).onDelete('cascade'),
    check('transfers_in_ne_out', sql`${t.inPlayerId} <> ${t.outPlayerId}`),
  ],
);

export const tradeOffers = sqliteTable(
  'trade_offers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    leagueId: integer('league_id').notNull().references(() => leagues.id, { onDelete: 'cascade' }),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    fromUserId: integer('from_user_id').notNull().references(() => users.id),
    toUserId: integer('to_user_id').notNull().references(() => users.id),
    /** stale = an item changed owner before accept; expired = matchday locked while pending. */
    status: text('status', { enum: ['pending', 'accepted', 'rejected', 'cancelled', 'expired', 'stale'] })
      .notNull()
      .default('pending'),
    message: text('message'),
    createdAt: createdAt(),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('trade_offers_inbox_idx').on(t.leagueId, t.toUserId, t.status),
    index('trade_offers_outbox_idx').on(t.leagueId, t.fromUserId, t.status),
    check('trade_offers_not_self', sql`${t.fromUserId} <> ${t.toUserId}`),
    check(
      'trade_offers_status_ck',
      sql`${t.status} IN ('pending','accepted','rejected','cancelled','expired','stale')`,
    ),
  ],
);

export const tradeOfferItems = sqliteTable(
  'trade_offer_items',
  {
    offerId: integer('offer_id').notNull().references(() => tradeOffers.id, { onDelete: 'cascade' }),
    playerId: integer('player_id').notNull().references(() => players.id),
    /** Manager who owns and gives this player when the offer is made. */
    giverUserId: integer('giver_user_id').notNull().references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.offerId, t.playerId] })],
);

// ---------------------------------------------------------------- scoring

export const matchdayScores = sqliteTable(
  'matchday_scores',
  {
    leagueId: integer('league_id').notNull(),
    userId: integer('user_id').notNull(),
    matchdayId: integer('matchday_id').notNull().references(() => matchdays.id),
    points: integer('points').notNull(),
    /** JSON per-player breakdown incl. auto-subs and captaincy, for the matchday detail screen. */
    breakdown: text('breakdown', { mode: 'json' }).notNull(),
    computedAt: integer('computed_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.userId, t.matchdayId] }),
    index('matchday_scores_table_idx').on(t.leagueId, t.matchdayId, t.points),
    foreignKey({
      columns: [t.leagueId, t.userId],
      foreignColumns: [leagueMembers.leagueId, leagueMembers.userId],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- triggers (applied by a custom migration in Phase 1)

export const TRIGGERS_SQL: readonly string[] = [
  `CREATE TRIGGER IF NOT EXISTS league_members_max
   BEFORE INSERT ON league_members
   WHEN (SELECT COUNT(*) FROM league_members WHERE league_id = NEW.league_id)
        >= (SELECT max_managers FROM leagues WHERE id = NEW.league_id)
   BEGIN SELECT RAISE(ABORT, 'league_full'); END;`,
  `CREATE TRIGGER IF NOT EXISTS squad_players_max
   BEFORE INSERT ON squad_players
   WHEN (SELECT COUNT(*) FROM squad_players WHERE league_id = NEW.league_id AND user_id = NEW.user_id) >= ${SQUAD_SIZE}
   BEGIN SELECT RAISE(ABORT, 'squad_full'); END;`,
];
