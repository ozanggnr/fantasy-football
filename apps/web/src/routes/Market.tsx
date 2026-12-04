import { useDeferredValue, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  MAX_PLAYERS_PER_CLUB,
  POSITIONS,
  SQUAD_SIZE,
  STARTING_BUDGET,
  formatPrice,
  squadCost,
  squadLimitIssue,
  type Position,
} from '@ffp/shared';
import { api, errorMessage } from '../lib/api';
import { PLAYERS_PAGE_SIZE, usePlayers, useSquads, useTransfers, type PlayerFilters } from '../lib/queries';
import { toast } from '../lib/toast';
import { useLeagueContext } from '../lib/use-league';
import type { MarketPlayer, Player } from '../lib/types';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { Button, Empty, ErrorNote, PageLoading, PositionBadge } from '../components/ui';
import { TransferSheet } from '../components/TransferSheet';

const AVAILABILITY = [
  { value: 'free', label: 'Free' },
  { value: 'all', label: 'All' },
  { value: 'owned', label: 'Taken' },
] as const;

const chip = (active: boolean): string =>
  `min-h-10 shrink-0 rounded-full border px-4 text-sm font-semibold transition ${
    active ? 'border-flood bg-flood/10 text-flood' : 'border-line bg-panel text-muted hover:text-text'
  }`;

interface RowProps {
  player: MarketPlayer;
  action: 'pick' | 'swap' | 'none';
  /** Why a pick is not possible right now (budget, club limit); null when it is. */
  blockedReason: string | null;
  busy: boolean;
  onAction: () => void;
}

function PlayerRow({ player, action, blockedReason, busy, onAction }: RowProps) {
  return (
    <li className="flex min-h-[4.5rem] items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2">
      <PlayerAvatar player={player} size="size-12" className="ring-white/20" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate font-semibold">
          <PositionBadge position={player.position} />
          <span className="truncate">{player.name}</span>
        </p>
        <p className="truncate text-xs text-muted">{player.owner ? `${player.club} · ${player.owner.teamName}` : player.club}</p>
        {!player.owner && blockedReason ? <p className="truncate text-xs text-gk">{blockedReason}</p> : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="font-mono text-sm font-bold tabular-nums">{formatPrice(player.price)}</span>
        {player.owner ? (
          <span className="rounded-md bg-panel-2 px-2 py-1 text-[11px] font-semibold uppercase text-muted">Taken</span>
        ) : action === 'none' ? null : (
          <Button variant="primary" busy={busy} disabled={blockedReason !== null} onClick={onAction} className="min-h-10">
            {action === 'pick' ? 'Pick' : 'Swap in'}
          </Button>
        )}
      </div>
    </li>
  );
}

/** Budget and club-limit trouble for taking `player` into an incomplete squad, in words. */
function pickBlock(squad: readonly Player[], player: MarketPlayer): string | null {
  const issue = squadLimitIssue([...squad, player], squad);
  if (issue === 'budget_exceeded') return `Costs ${formatPrice(player.price)}, you have ${formatPrice(STARTING_BUDGET - squadCost(squad))}`;
  if (issue === 'club_limit') return `You already have ${MAX_PLAYERS_PER_CLUB} from ${player.club}`;
  return null;
}

/** The player pool. First come, first served: a free player is yours the moment you pick him. */
export function Market() {
  const { leagueId, me } = useLeagueContext();
  const queryClient = useQueryClient();
  const [position, setPosition] = useState<Position | undefined>();
  const [availability, setAvailability] = useState<PlayerFilters['availability']>('free');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [swapTarget, setSwapTarget] = useState<MarketPlayer | null>(null);

  const q = useDeferredValue(search.trim());
  const filters: PlayerFilters = { availability, offset, ...(position ? { position } : {}), ...(q ? { q } : {}) };
  const players = usePlayers(leagueId, filters);
  const squads = useSquads(leagueId);
  const transfers = useTransfers(leagueId);

  const mine = squads.data?.find((squad) => squad.userId === me?.id);
  const squadFull = (mine?.players.length ?? 0) >= SQUAD_SIZE;

  const pick = useMutation({
    mutationFn: (playerId: number) => api.post(`/leagues/${leagueId}/squad`, { playerId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId] });
      toast('Added to your squad', 'success');
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId, 'players'] });
      toast(errorMessage(error), 'error');
    },
  });

  const reset = (apply: () => void): void => {
    apply();
    setOffset(0);
  };

  const total = players.data?.total ?? 0;
  const counts = mine?.counts;

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3 rounded-2xl border border-line bg-panel px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-widest text-muted">Budget left</p>
          <p className={`font-mono text-2xl font-bold tabular-nums ${(mine?.remaining ?? 0) < 0 ? 'text-danger' : 'text-flood'}`}>
            {formatPrice(mine?.remaining ?? STARTING_BUDGET)}
          </p>
        </div>
        <p className="text-right text-xs text-muted">
          <span className="font-semibold text-text">{mine?.players.length ?? 0}/{SQUAD_SIZE}</span> players
          <br />
          {counts ? `GK ${counts.GK}/2 · DEF ${counts.DEF}/5 · MID ${counts.MID}/5 · FWD ${counts.FWD}/3` : ''}
          <br />
          Max {MAX_PLAYERS_PER_CLUB} per club
        </p>
      </div>

      <input
        type="search"
        value={search}
        onChange={(e) => reset(() => setSearch(e.target.value))}
        placeholder="Search players"
        aria-label="Search players"
        className="min-h-11 w-full rounded-xl border border-line bg-panel px-3 text-base placeholder:text-muted/60 focus:border-flood"
      />

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="group" aria-label="Position">
        <button type="button" className={chip(!position)} aria-pressed={!position} onClick={() => reset(() => setPosition(undefined))}>
          All
        </button>
        {POSITIONS.map((value) => (
          <button key={value} type="button" className={chip(position === value)} aria-pressed={position === value} onClick={() => reset(() => setPosition(value))}>
            {value}
          </button>
        ))}
      </div>
      <div className="flex gap-2" role="group" aria-label="Availability">
        {AVAILABILITY.map((option) => (
          <button key={option.value} type="button" className={chip(availability === option.value)} aria-pressed={availability === option.value} onClick={() => reset(() => setAvailability(option.value))}>
            {option.label}
          </button>
        ))}
      </div>

      {players.isPending ? <PageLoading /> : null}
      {players.isError ? <ErrorNote message={errorMessage(players.error)} onRetry={() => void players.refetch()} /> : null}
      {players.data && players.data.players.length === 0 ? (
        <Empty title="No players match" hint="Try another position or clear the search. Player data may still be syncing." />
      ) : null}

      <ul className={`space-y-2 transition-opacity ${players.isPlaceholderData ? 'opacity-60' : ''}`}>
        {players.data?.players.map((player) => (
          <PlayerRow
            key={player.id}
            player={player}
            action={squadFull ? 'swap' : 'pick'}
            blockedReason={squadFull ? null : pickBlock(mine?.players ?? [], player)}
            busy={pick.isPending && pick.variables === player.id}
            onAction={() => (squadFull ? setSwapTarget(player) : pick.mutate(player.id))}
          />
        ))}
      </ul>

      {total > PLAYERS_PAGE_SIZE ? (
        <div className="flex items-center justify-between pt-1">
          <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PLAYERS_PAGE_SIZE))}>
            Previous
          </Button>
          <span className="text-xs text-muted">
            {offset + 1}–{Math.min(offset + PLAYERS_PAGE_SIZE, total)} of {total}
          </span>
          <Button disabled={offset + PLAYERS_PAGE_SIZE >= total} onClick={() => setOffset(offset + PLAYERS_PAGE_SIZE)}>
            Next
          </Button>
        </div>
      ) : null}

      {swapTarget ? (
        <TransferSheet
          leagueId={leagueId}
          incoming={swapTarget}
          squad={mine?.players ?? []}
          allowance={transfers.data?.allowance}
          onClose={() => setSwapTarget(null)}
        />
      ) : null}
    </div>
  );
}
