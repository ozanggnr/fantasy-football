import type { PositionCounts } from './positions';

/** Managers allowed in one league. */
export const MIN_MANAGERS = 2;
export const MAX_MANAGERS = 5;

/** Squad composition: 2 GK, 5 DEF, 5 MID, 3 FWD. */
export const SQUAD_QUOTA: PositionCounts = Object.freeze({ GK: 2, DEF: 5, MID: 5, FWD: 3 });
export const SQUAD_SIZE = 15;

/** Matchday lineup: 11 starters (exactly 1 GK) + 4 ordered bench players. */
export const STARTERS_COUNT = 11;
export const BENCH_SIZE = 4;

/**
 * Fewest outfield players a lineup may field. Automatic substitutions never go below these,
 * so a lineup always stays a playable shape (3 DEF, 2 MID, 1 FWD at least).
 */
export const LINEUP_MINIMUMS: Readonly<Record<'DEF' | 'MID' | 'FWD', number>> = Object.freeze({ DEF: 3, MID: 2, FWD: 1 });

/** Free-agent swaps allowed per manager per matchday. Trades between managers do not count. */
export const FREE_AGENT_TRANSFERS_PER_MATCHDAY = 2;

/** Max players each side may put into one trade offer. */
export const MAX_PLAYERS_PER_TRADE_SIDE = 3;

/** Minutes before the first kickoff of a matchday when lineups, transfers and trades lock. */
export const LOCK_MINUTES_BEFORE_KICKOFF = 0;

/** Season key shared by leagues and matchdays: start year 2026 -> "2026-27". */
export const seasonLabel = (startYear: number): string =>
  `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
