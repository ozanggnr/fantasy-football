import type { Position } from './positions';

/**
 * Prices are whole tenths of a million: 75 means 7.5m. Integers keep every sum exact.
 * Every manager starts with the same budget and spends it on their 15 players.
 */
export const STARTING_BUDGET = 1000;

/** Most players from one real club a squad may hold. */
export const MAX_PLAYERS_PER_CLUB = 4;

export interface LimitedPlayer {
  club: string;
  price: number;
}

export type SquadLimitIssue = 'budget_exceeded' | 'club_limit';

export const squadCost = (players: readonly LimitedPlayer[]): number => players.reduce((sum, player) => sum + player.price, 0);

function countByClub(players: readonly LimitedPlayer[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const player of players) counts.set(player.club, (counts.get(player.club) ?? 0) + 1);
  return counts;
}

/**
 * The first rule this squad breaks, or null when it is allowed.
 *
 * Pass the squad as it was before a change as `before`: a squad that is already over a limit
 * (an admin changed a price, say) may still make changes that do not make it worse.
 */
export function squadLimitIssue(players: readonly LimitedPlayer[], before: readonly LimitedPlayer[] = []): SquadLimitIssue | null {
  const was = countByClub(before);
  const crowded = [...countByClub(players)].some(([club, n]) => n > MAX_PLAYERS_PER_CLUB && n > (was.get(club) ?? 0));
  if (crowded) return 'club_limit';
  const cost = squadCost(players);
  return cost > STARTING_BUDGET && cost > squadCost(before) ? 'budget_exceeded' : null;
}

/** 75 -> "7.5m". */
export const formatPrice = (tenths: number): string => `${(tenths / 10).toFixed(1)}m`;

const BASE_PRICE: Readonly<Record<Position, number>> = { GK: 45, DEF: 50, MID: 65, FWD: 75 };
const ELITE_PREMIUM = 40;
const STRONG_PREMIUM = 20;

const ELITE_CLUBS = [
  'real madrid',
  'manchester city',
  'bayern',
  'paris saint germain',
  'psg',
  'liverpool',
  'barcelona',
  'arsenal',
  'inter',
  'internazionale',
];
const STRONG_CLUBS = [
  'atletico madrid',
  'atletico de madrid',
  'borussia dortmund',
  'juventus',
  'milan',
  'chelsea',
  'tottenham',
  'napoli',
  'atalanta',
  'newcastle',
  'aston villa',
  'leverkusen',
  'benfica',
  'sporting',
  'porto',
];

const normalise = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/-/g, ' ');

const mentions = (club: string, names: readonly string[]): boolean =>
  names.some((name) => new RegExp(`\\b${name}\\b`).test(club));

/**
 * A starting price when no source gives one: a base by position plus a premium for the big clubs.
 * An admin can change any player's price afterwards.
 */
export function defaultPrice(position: Position, club: string): number {
  const name = normalise(club);
  const premium = mentions(name, ELITE_CLUBS) ? ELITE_PREMIUM : mentions(name, STRONG_CLUBS) ? STRONG_PREMIUM : 0;
  return BASE_PRICE[position] + premium;
}

/** The stored photo, or API-Football's public image for that player. */
export const playerPhotoUrl = (stored: string | null, apiId: number): string =>
  stored ?? `https://media.api-sports.io/football/players/${apiId}.png`;
