import type { Position } from '@ffp/shared';

/** Response shapes of the server API. Dates arrive as ISO strings. */

export interface User {
  id: number;
  username: string;
}

export interface Member {
  userId: number;
  username: string;
  teamName: string;
  color: string;
  isAdmin: boolean;
}

export interface League {
  id: number;
  name: string;
  season: string;
  maxManagers: number;
  memberCount: number;
  isAdmin: boolean;
  inviteCode?: string;
  members: Member[];
}

export interface Player {
  id: number;
  name: string;
  club: string;
  position: Position;
  photoUrl: string | null;
  /** Shirt number at his club, when known. */
  number: number | null;
  /** Tenths of a million (75 = 7.5m). */
  price: number;
  active: boolean;
  /** Why he is doubtful for the next matchday ("Knee Injury"), or null when fit. */
  injury: string | null;
}

export interface MarketPlayer extends Player {
  owner: { userId: number; teamName: string } | null;
}

export interface Squad {
  userId: number;
  teamName: string;
  color: string;
  counts: Record<Position, number>;
  /** Tenths of a million. */
  budget: number;
  spent: number;
  remaining: number;
  players: Player[];
}

export interface MatchdayRef {
  id: number;
  round: string;
  lockAt: string;
  locked: boolean;
}

export interface LineupView {
  formation: string;
  starters: Player[];
  bench: Player[];
  captainId: number;
  viceId: number;
  confirmedAt: string | null;
}

export interface LineupState {
  matchday: MatchdayRef | null;
  source: 'saved' | 'carried' | 'none';
  carriedFrom: { id: number; round: string } | null;
  lineup: LineupView | null;
}

export interface Allowance {
  limit: number;
  used: number;
  remaining: number;
}

export interface TransferInfo {
  matchday: MatchdayRef | null;
  allowance: Allowance;
  transfers: Array<{ id: number; out: Player | null; in: Player | null; createdAt: string }>;
}

export type OfferStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired' | 'stale';

export interface Offer {
  id: number;
  status: OfferStatus;
  message: string | null;
  fromUserId: number;
  fromTeam: string;
  toUserId: number;
  toTeam: string;
  createdAt: string;
  resolvedAt: string | null;
  give: Player[];
  receive: Player[];
}

export interface StandingRow {
  rank: number;
  userId: number;
  teamName: string;
  total: number;
  matchdaysScored: number;
  lastMatchdayPoints: number | null;
}

export interface PlayerScore {
  playerId: number;
  name: string;
  position: Position;
  role: 'starter' | 'sub_in' | 'sub_out' | 'bench';
  played: boolean;
  basePoints: number;
  multiplier: number;
  points: number;
  items: Array<{ label: string; points: number }>;
  overridden: boolean;
}

export interface ScoreBreakdown {
  noLineup: boolean;
  formation: string | null;
  total: number;
  players: PlayerScore[];
  substitutions: Array<{ outId: number; inId: number }>;
  captainId: number | null;
}

export interface MatchdayTableRow {
  rank: number;
  userId: number;
  teamName: string;
  points: number;
  breakdown: ScoreBreakdown;
}
