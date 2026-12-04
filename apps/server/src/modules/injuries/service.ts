import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { fixtures, matchdays, playerInjuries, players, squadPlayers } from '../../db/schema';
import type { InjurySource } from '../../integrations/apifootball/client';
import { matchPlayer, type LocalPlayer } from '../../integrations/matching';
import type { EventHub } from '../events/hub';
import type { Matchday } from '../matchdays/current';

/** How long before a matchday's first kickoff its injury list is fetched. */
export const INJURY_CHECK_LEAD_MS = 24 * 60 * 60 * 1000;

/** An injury counts for a matchday when its fixture is within this of the matchday's first or last kickoff. */
const WINDOW_MS = 12 * 60 * 60 * 1000;

export interface InjuryAlert {
  userId: number;
  leagueId: number;
  /** Names of this manager's players who are doubtful. */
  players: string[];
}

export interface InjuryCheckResult {
  /** Players of ours found on the provider's list for this matchday. */
  injured: number;
  alerts: InjuryAlert[];
}

/**
 * Matchdays inside their last 24 hours before kickoff that have not had their injury check yet.
 * A locked matchday is never due: managers can no longer act on the news.
 */
export function matchdaysDueForInjuryCheck(db: Db, now: Date): Matchday[] {
  return db
    .select()
    .from(matchdays)
    .where(
      and(
        isNull(matchdays.injuriesCheckedAt),
        gt(matchdays.lockAt, now),
        lte(matchdays.firstKickoff, new Date(now.getTime() + INJURY_CHECK_LEAD_MS)),
      ),
    )
    .orderBy(matchdays.sortOrder)
    .all();
}

function kickoffRange(db: Db, matchdayId: number): { first: number; last: number } | null {
  const times = db
    .select({ kickoff: fixtures.kickoff })
    .from(fixtures)
    .where(eq(fixtures.matchdayId, matchdayId))
    .all()
    .map((row) => row.kickoff.getTime());
  return times.length === 0 ? null : { first: Math.min(...times), last: Math.max(...times) };
}

/**
 * Fetch who is injured, keep the ones that are in our player table and play in this matchday, and work out
 * which managers own them. One provider request. Stored in one transaction together with the "checked" mark,
 * so a matchday is checked once and a failed fetch (which throws before any write) is simply tried again later.
 */
export async function checkInjuries(
  db: Db,
  source: InjurySource,
  matchday: Matchday,
  options: { league: number; season: number },
  now: Date,
): Promise<InjuryCheckResult> {
  const items = await source.getInjuries(options);
  const range = kickoffRange(db, matchday.id) ?? { first: matchday.firstKickoff.getTime(), last: matchday.firstKickoff.getTime() };
  const locals: LocalPlayer[] = db.select({ id: players.id, apiId: players.apiId, name: players.name, club: players.club }).from(players).all();

  const found = new Map<number, { type: string | null; reason: string | null }>();
  for (const item of items) {
    const at = new Date(item.fixture.date).getTime();
    if (Number.isNaN(at) || at < range.first - WINDOW_MS || at > range.last + WINDOW_MS) continue;
    const player = matchPlayer({ apiId: item.player.id, name: item.player.name, club: item.team.name }, locals);
    if (player) found.set(player.id, { type: item.player.type ?? null, reason: item.player.reason ?? null });
  }

  db.transaction(
    (tx) => {
      tx.delete(playerInjuries).where(eq(playerInjuries.matchdayId, matchday.id)).run();
      for (const [playerId, detail] of found) {
        tx.insert(playerInjuries).values({ playerId, matchdayId: matchday.id, ...detail, detectedAt: now }).run();
      }
      tx.update(matchdays).set({ injuriesCheckedAt: now }).where(eq(matchdays.id, matchday.id)).run();
    },
    { behavior: 'immediate' },
  );

  return { injured: found.size, alerts: alertsFor(db, [...found.keys()]) };
}

/** One alert per manager per league, listing the players they own who are doubtful. */
function alertsFor(db: Db, playerIds: readonly number[]): InjuryAlert[] {
  if (playerIds.length === 0) return [];
  const owned = db
    .select({ userId: squadPlayers.userId, leagueId: squadPlayers.leagueId, name: players.name })
    .from(squadPlayers)
    .innerJoin(players, eq(players.id, squadPlayers.playerId))
    .where(inArray(squadPlayers.playerId, [...playerIds]))
    .orderBy(players.name)
    .all();

  const byManager = new Map<string, InjuryAlert>();
  for (const row of owned) {
    const key = `${row.leagueId}:${row.userId}`;
    const existing = byManager.get(key);
    byManager.set(key, existing ? { ...existing, players: [...existing.players, row.name] } : { userId: row.userId, leagueId: row.leagueId, players: [row.name] });
  }
  return [...byManager.values()];
}

/** Tell each affected manager who is connected. The squad screen shows the same news to everyone else. */
export function publishInjuryAlerts(hub: EventHub, alerts: readonly InjuryAlert[]): void {
  for (const alert of alerts) {
    hub.publish([alert.userId], { type: 'player_injured', leagueId: alert.leagueId, players: alert.players });
  }
}
