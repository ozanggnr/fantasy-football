import { useMemo, useState } from 'react';
import { DndContext, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getFormation } from '@ffp/shared';
import { api, errorMessage } from '../lib/api';
import {
  autoLineup,
  canSwap,
  changeFormation,
  fromView,
  lineupIssue,
  setCaptain,
  setVice,
  swapSlots,
  toPayload,
  type LineupDraft,
  type Slot,
} from '../lib/lineup-edit';
import { keys } from '../lib/queries';
import { toast } from '../lib/toast';
import type { LineupState, Player } from '../lib/types';
import { Bench } from './Bench';
import { FormationPicker } from './FormationPicker';
import { Pitch, slotId } from './Pitch';
import { surname } from './PlayerChip';
import { Button } from './ui';

interface ClubEditorProps {
  leagueId: number;
  squad: Player[];
  state: LineupState;
}

const PITCH_SLOTS = 11;
const BENCH_SLOTS = 4;

const allSlots = (): Slot[] => [
  ...Array.from({ length: PITCH_SLOTS }, (_, index): Slot => ({ zone: 'pitch', index })),
  ...Array.from({ length: BENCH_SLOTS }, (_, index): Slot => ({ zone: 'bench', index })),
];

function parseSlot(id: unknown): Slot | null {
  const [zone, index] = String(id).split(':');
  return (zone === 'pitch' || zone === 'bench') && index !== undefined ? { zone, index: Number(index) } : null;
}

const sameSlot = (a: Slot, b: Slot): boolean => a.zone === b.zone && a.index === b.index;

type Status = { tone: 'ok' | 'warn' | 'muted'; text: string };

function describeStatus(state: LineupState): Status {
  if (!state.matchday) return { tone: 'muted', text: 'No matchday scheduled yet' };
  if (state.source === 'saved' && state.lineup?.confirmedAt) return { tone: 'ok', text: 'Confirmed for this matchday' };
  if (state.source === 'saved') return { tone: 'warn', text: 'Draft: not confirmed yet' };
  if (state.source === 'carried') {
    return { tone: 'warn', text: `Not confirmed. ${state.carriedFrom?.round ?? 'Last week'}'s lineup will play unless you confirm` };
  }
  return { tone: 'warn', text: 'No lineup yet. Confirm one before the lock' };
}

const TONE: Readonly<Record<Status['tone'], string>> = {
  ok: 'border-ok/40 bg-ok/10 text-ok',
  warn: 'border-gk/40 bg-gk/10 text-gk',
  muted: 'border-line bg-panel text-muted',
};

/** The My Club editor: pick a shape, move players by tap or drag, choose the captain, confirm. */
export function ClubEditor({ leagueId, squad, state }: ClubEditorProps) {
  const queryClient = useQueryClient();
  const initial = useMemo<LineupDraft>(() => (state.lineup ? fromView(state.lineup) : autoLineup(squad)), [state.lineup, squad]);
  const [draft, setDraft] = useState<LineupDraft>(initial);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [dragging, setDragging] = useState<Slot | null>(null);

  const disabled = state.matchday === null || state.matchday.locked;
  const byId = useMemo(() => new Map(squad.map((p) => [p.id, p])), [squad]);
  const formation = getFormation(draft.formation);
  const issue = lineupIssue(draft, squad);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const status = describeStatus(state);
  const confirmed = state.source === 'saved' && state.lineup?.confirmedAt != null;

  const activeSlot = dragging ?? selected;
  const targets = useMemo(
    () => new Set(activeSlot ? allSlots().filter((slot) => canSwap(draft, squad, activeSlot, slot)).map(slotId) : []),
    [activeSlot, draft, squad],
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const save = useMutation({
    mutationFn: (confirm: boolean) => api.put<LineupState>(`/leagues/${leagueId}/lineup`, toPayload(draft, confirm)),
    onSuccess: (next, confirm) => {
      queryClient.setQueryData(keys.lineup(leagueId), next);
      toast(confirm ? 'Lineup confirmed' : 'Draft saved', 'success');
    },
    onError: (error) => toast(errorMessage(error), 'error'),
  });

  const trySwap = (from: Slot, to: Slot): boolean => {
    if (!canSwap(draft, squad, from, to)) return false;
    setDraft(swapSlots(draft, squad, from, to));
    return true;
  };

  const onTap = (slot: Slot): void => {
    if (disabled) return;
    if (!selected) return setSelected(slot);
    if (sameSlot(selected, slot)) return setSelected(null);
    setSelected(trySwap(selected, slot) ? null : slot);
  };

  const onDragStart = (event: DragStartEvent): void => {
    setSelected(null);
    setDragging(parseSlot(event.active.id));
  };

  const onDragEnd = (event: DragEndEvent): void => {
    const from = parseSlot(event.active.id);
    const to = event.over ? parseSlot(event.over.id) : null;
    setDragging(null);
    if (from && to) trySwap(from, to);
  };

  if (!formation) return null;

  const starters = draft.starters.map((id) => byId.get(id));
  const selectedStarter = selected?.zone === 'pitch' ? byId.get(draft.starters[selected.index] ?? -1) : undefined;

  return (
    <div className="space-y-4">
      <p role="status" className={`rounded-xl border px-3 py-2 text-sm font-medium ${TONE[status.tone]}`}>
        {status.text}
      </p>

      <FormationPicker
        value={draft.formation}
        disabled={disabled}
        onChange={(id) => {
          setSelected(null);
          setDraft(changeFormation(draft, squad, id));
        }}
      />

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <Pitch
          formation={formation}
          starters={starters}
          captainId={draft.captainId}
          viceId={draft.viceId}
          selected={selected}
          targets={targets}
          active={activeSlot !== null}
          disabled={disabled}
          onTap={onTap}
        />
        <Bench
          players={draft.bench.map((id) => byId.get(id))}
          selected={selected}
          targets={targets}
          active={activeSlot !== null}
          disabled={disabled}
          onTap={onTap}
        />
      </DndContext>

      {selectedStarter ? (
        <div className="flex items-center gap-2 rounded-2xl border border-flood/40 bg-flood/5 p-3">
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="font-semibold">{surname(selectedStarter.name)}</span>
            <span className="text-muted"> selected</span>
          </p>
          <Button onClick={() => setDraft(setCaptain(draft, selectedStarter.id))} disabled={draft.captainId === selectedStarter.id}>
            Captain
          </Button>
          <Button onClick={() => setDraft(setVice(draft, selectedStarter.id))} disabled={draft.viceId === selectedStarter.id}>
            Vice
          </Button>
        </div>
      ) : (
        <p className="px-1 text-center text-xs text-muted">
          {disabled ? 'Locked until the matchday ends.' : 'Tap a player, then tap who to swap with. Or drag. Captain scores double.'}
        </p>
      )}

      <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] pointer-events-none z-10 -mx-4 space-y-2 bg-gradient-to-t from-ink via-ink/95 to-transparent px-4 pb-2 pt-4">
        {issue && !disabled ? <p className="text-center text-xs text-gk">{issue}</p> : null}
        <div className="pointer-events-auto grid grid-cols-[1fr_auto] gap-2">
          <Button
            variant="primary"
            busy={save.isPending && save.variables === true}
            disabled={disabled || issue !== null || (confirmed && !dirty)}
            onClick={() => save.mutate(true)}
          >
            {confirmed && dirty ? 'Confirm changes' : confirmed ? 'Lineup confirmed' : 'Confirm lineup'}
          </Button>
          <Button busy={save.isPending && save.variables === false} disabled={disabled || issue !== null || !dirty} onClick={() => save.mutate(false)}>
            Save draft
          </Button>
        </div>
      </div>
    </div>
  );
}
