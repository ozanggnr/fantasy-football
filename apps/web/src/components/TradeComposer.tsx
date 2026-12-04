import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { toast } from '../lib/toast';
import type { Squad } from '../lib/types';
import { Button, ManagerDot, PositionBadge } from './ui';

const MAX_PER_SIDE = 3;

interface TradeComposerProps {
  leagueId: number;
  mine: Squad;
  rivals: Squad[];
  onDone: () => void;
}

function toggle(ids: readonly number[], id: number): number[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return ids.length >= MAX_PER_SIDE ? [...ids] : [...ids, id];
}

function Picker({ title, squad, chosen, onToggle }: { title: string; squad: Squad; chosen: number[]; onToggle: (id: number) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium uppercase tracking-wide text-muted">
        {title} <span className="text-text">({chosen.length}/{MAX_PER_SIDE})</span>
      </legend>
      <ul className="grid grid-cols-1 gap-1.5">
        {squad.players.map((player) => {
          const on = chosen.includes(player.id);
          return (
            <li key={player.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(player.id)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 text-left text-sm transition ${on ? 'border-flood bg-flood/10' : 'border-line bg-panel-2'}`}
              >
                <PositionBadge position={player.position} />
                <span className="min-w-0 flex-1 truncate">{player.name}</span>
                <span className="text-xs text-muted">{player.club}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** Propose a swap: up to three of yours for up to three of theirs, same number each way. */
export function TradeComposer({ leagueId, mine, rivals, onDone }: TradeComposerProps) {
  const queryClient = useQueryClient();
  const [toUserId, setToUserId] = useState<number | null>(rivals[0]?.userId ?? null);
  const [give, setGive] = useState<number[]>([]);
  const [receive, setReceive] = useState<number[]>([]);
  const [message, setMessage] = useState('');

  const rival = rivals.find((squad) => squad.userId === toUserId);
  const balanced = give.length > 0 && give.length === receive.length;

  const send = useMutation({
    mutationFn: () =>
      api.post(`/leagues/${leagueId}/trades`, { toUserId, give, receive, ...(message.trim() ? { message: message.trim() } : {}) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId, 'trades'] });
      toast('Offer sent', 'success');
      onDone();
    },
    onError: (error) => toast(errorMessage(error), 'error'),
  });

  return (
    <div className="space-y-4 rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-display text-2xl font-bold uppercase">New offer</h2>

      <div role="radiogroup" aria-label="Trade with" className="flex flex-wrap gap-2">
        {rivals.map((squad) => (
          <button
            key={squad.userId}
            type="button"
            role="radio"
            aria-checked={squad.userId === toUserId}
            onClick={() => {
              setToUserId(squad.userId);
              setReceive([]);
            }}
            className={`flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold ${squad.userId === toUserId ? 'border-flood bg-flood/10 text-flood' : 'border-line text-muted'}`}
          >
            <ManagerDot color={squad.color} />
            {squad.teamName}
          </button>
        ))}
      </div>

      <Picker title="You give" squad={mine} chosen={give} onToggle={(id) => setGive(toggle(give, id))} />
      {rival ? <Picker title="You get" squad={rival} chosen={receive} onToggle={(id) => setReceive(toggle(receive, id))} /> : null}

      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={200}
        rows={2}
        placeholder="Add a note (optional)"
        aria-label="Note"
        className="w-full rounded-xl border border-line bg-ink p-3 text-base placeholder:text-muted/60 focus:border-flood"
      />

      {give.length > 0 && !balanced ? <p className="text-xs text-gk">Trade the same number of players each way.</p> : null}

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Button variant="primary" busy={send.isPending} disabled={!balanced || toUserId === null} onClick={() => send.mutate()}>
          Send offer
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
