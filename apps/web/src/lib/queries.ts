import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import type { Position } from '@ffp/shared';
import { api } from './api';
import type {
  League,
  LineupState,
  MarketPlayer,
  MatchdayTableRow,
  Offer,
  OfferStatus,
  Squad,
  StandingRow,
  TransferInfo,
  User,
} from './types';

/** Every league-scoped key starts with ['league', id], so one invalidation refreshes the whole league. */
export const keys = {
  me: ['me'] as const,
  leagues: ['leagues'] as const,
  league: (id: number) => ['league', id] as const,
  lineup: (id: number) => ['league', id, 'lineup'] as const,
  squads: (id: number) => ['league', id, 'squads'] as const,
  players: (id: number, filters: PlayerFilters) => ['league', id, 'players', filters] as const,
  transfers: (id: number) => ['league', id, 'transfers'] as const,
  trades: (id: number) => ['league', id, 'trades'] as const,
  standings: (id: number) => ['league', id, 'standings'] as const,
  table: (id: number, matchdayId: number) => ['league', id, 'table', matchdayId] as const,
};

const MINUTE_MS = 60_000;

export const meQuery = queryOptions({
  queryKey: keys.me,
  queryFn: async () => (await api.get<{ user: User }>('/auth/me')).user,
  staleTime: MINUTE_MS,
  retry: false,
});

export const useLeagues = () =>
  useQuery({
    queryKey: keys.leagues,
    queryFn: async () => (await api.get<{ leagues: League[] }>('/leagues')).leagues,
  });

export const useLeague = (id: number) =>
  useQuery({
    queryKey: keys.league(id),
    queryFn: async () => (await api.get<{ league: League }>(`/leagues/${id}`)).league,
  });

export const useLineup = (id: number) =>
  useQuery({ queryKey: keys.lineup(id), queryFn: () => api.get<LineupState>(`/leagues/${id}/lineup`) });

export const useSquads = (id: number) =>
  useQuery({
    queryKey: keys.squads(id),
    queryFn: async () => (await api.get<{ squads: Squad[] }>(`/leagues/${id}/squads`)).squads,
  });

export interface PlayerFilters {
  position?: Position;
  q?: string;
  availability: 'all' | 'free' | 'owned';
  offset: number;
}

export const PLAYERS_PAGE_SIZE = 40;

export const usePlayers = (id: number, filters: PlayerFilters) =>
  useQuery({
    queryKey: keys.players(id, filters),
    queryFn: () => {
      const params = new URLSearchParams({
        availability: filters.availability,
        limit: String(PLAYERS_PAGE_SIZE),
        offset: String(filters.offset),
      });
      if (filters.position) params.set('position', filters.position);
      if (filters.q) params.set('q', filters.q);
      return api.get<{ players: MarketPlayer[]; total: number }>(`/leagues/${id}/players?${params}`);
    },
    placeholderData: keepPreviousData,
  });

export const useTransfers = (id: number) =>
  useQuery({ queryKey: keys.transfers(id), queryFn: () => api.get<TransferInfo>(`/leagues/${id}/transfers`) });

export const useTrades = (id: number) =>
  useQuery({
    queryKey: keys.trades(id),
    queryFn: async () => (await api.get<{ offers: Offer[] }>(`/leagues/${id}/trades`)).offers,
  });

export const useStandings = (id: number) =>
  useQuery({
    queryKey: keys.standings(id),
    queryFn: () =>
      api.get<{ standings: StandingRow[]; scoredMatchdays: Array<{ id: number; round: string }> }>(`/leagues/${id}/leaderboard`),
  });

export const useMatchdayTable = (id: number, matchdayId: number) =>
  useQuery({
    queryKey: keys.table(id, matchdayId),
    queryFn: () =>
      api.get<{ matchday: { id: number; round: string; status: string }; table: MatchdayTableRow[] }>(
        `/leagues/${id}/matchdays/${matchdayId}/scores`,
      ),
  });

export const isOpenOffer = (status: OfferStatus): boolean => status === 'pending';
