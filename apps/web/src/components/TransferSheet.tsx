import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { toast } from '../lib/toast';
import type { Allowance, MarketPlayer, Player } from '../lib/types';
import { formatPrice, squadLimitIssue } from '@ffp/shared';
import { PlayerAvatar } from './PlayerAvatar';
import { Button } from './ui';

interface TransferSheetProps {
  leagueId: number;
  incoming: MarketPlayer;
  /** My whole squad. Only players of the incoming position can make room. */
  squad: Player[];
  allowance: Allowance | undefined;
  onClose: () => void;
}

/** Bottom sheet: choose which of your players leaves to make room for the one you picked. */
/** Why releasing `leaving` for `incoming` is not allowed, in words; null when it is. */
function swapBlock(squad: readonly Player[], leaving: Player, incoming: MarketPlayer): string | null {
  const issue = squadLimitIssue([...squad.filter((p) => p.id !== leaving.id), incoming], squad);
  if (issue === 'budget_exceeded') return `Over budget: ${incoming.name} costs ${formatPrice(incoming.price - leaving.price)} more`;
  if (issue === 'club_limit') return `Would be a fifth player from ${incoming.club}`;
  return null;
}

export function TransferSheet({ leagueId, incoming, squad, allowance, onClose }: TransferSheetProps) {
  const candidates = squad.filter((p) => p.position === incoming.position);
  const queryClient = useQueryClient();
  const swap = useMutation({
    mutationFn: (outPlayerId: number) => api.post(`/leagues/${leagueId}/transfers`, { outPlayerId, inPlayerId: incoming.id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId] });
      toast(`${incoming.name} joined your squad`, 'success');
      onClose();
    },
    onError: (error) => toast(errorMessage(error), 'error'),
  });

  const none = allowance !== undefined && allowance.remaining <= 0;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Swap in ${incoming.name}`}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[80dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-3xl border border-line bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold uppercase leading-tight">Swap in {incoming.name}</h2>
            <p className="text-sm text-muted">
              {allowance ? `${allowance.remaining} of ${allowance.limit} transfers left this matchday.` : 'Pick who leaves.'}
            </p>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </header>

        {none ? <p className="rounded-xl border border-gk/40 bg-gk/10 p-3 text-sm text-gk">No transfers left until the next matchday.</p> : null}

        <ul className="space-y-2">
          {candidates.map((player) => {
            const block = swapBlock(squad, player, incoming);
            return (
              <li key={player.id}>
                <button
                  type="button"
                  disabled={none || swap.isPending || block !== null}
                  onClick={() => swap.mutate(player.id)}
                  className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-line bg-panel-2 px-3 py-2 text-left transition hover:border-danger disabled:opacity-50"
                >
                  <PlayerAvatar player={player} size="size-11" className="ring-white/20" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{player.name}</span>
                    <span className="block truncate text-xs text-muted">{block ?? `${player.club} · ${formatPrice(player.price)}`}</span>
                  </span>
                  <span className="text-xs font-semibold uppercase text-danger">Release</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
