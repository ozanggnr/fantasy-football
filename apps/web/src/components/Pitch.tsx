import type { Formation } from '@ffp/shared';
import type { Slot } from '../lib/lineup-edit';
import type { Player } from '../lib/types';
import { PlayerChip, type ChipState } from './PlayerChip';

interface PitchProps {
  formation: Formation;
  /** In pitch-slot order: GK first, then each formation row back to front. */
  starters: ReadonlyArray<Player | undefined>;
  captainId: number;
  viceId: number;
  selected: Slot | null;
  /** Slots the selected (or dragged) player may swap with; empty when nothing is active. */
  targets: ReadonlySet<string>;
  active: boolean;
  disabled: boolean;
  onTap: (slot: Slot) => void;
}

interface Row {
  /** Index of the first slot of this row in `starters`. */
  start: number;
  size: number;
}

/** Attackers on top, goalkeeper at the bottom, as a manager sees the pitch from behind their own goal. */
function rowsTopToBottom(formation: Formation): Row[] {
  let start = 1;
  const rows = formation.rows.map((size) => {
    const row = { start, size };
    start += size;
    return row;
  });
  return [...rows.reverse(), { start: 0, size: 1 }];
}

export const slotId = (slot: Slot): string => `${slot.zone}:${slot.index}`;

export function Pitch({ formation, starters, captainId, viceId, selected, targets, active, disabled, onTap }: PitchProps) {
  const stateOf = (id: string): ChipState => (!active ? 'idle' : targets.has(id) ? 'target' : 'blocked');

  return (
    <div className="pitch relative mx-auto aspect-[10/11] w-full max-w-md overflow-hidden rounded-3xl border border-white/10">
      <PitchMarkings />
      <div className="relative flex h-full flex-col justify-around px-2 py-4">
        {rowsTopToBottom(formation).map((row) => (
          <div key={row.start} className="flex items-center justify-around">
            {Array.from({ length: row.size }, (_, offset) => {
              const index = row.start + offset;
              const player = starters[index];
              const slot: Slot = { zone: 'pitch', index };
              const id = slotId(slot);
              const isSelected = selected?.zone === 'pitch' && selected.index === index;
              return (
                <PlayerChip
                  key={id}
                  slotId={id}
                  player={player}
                  isCaptain={player?.id === captainId}
                  isVice={player?.id === viceId}
                  selected={isSelected}
                  state={isSelected ? 'idle' : stateOf(id)}
                  disabled={disabled}
                  onTap={() => onTap(slot)}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function PitchMarkings() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 text-white/20">
      <div className="absolute inset-x-[27%] top-0 h-[15%] rounded-b-md border-x border-b border-current" />
      <div className="absolute inset-x-[27%] bottom-0 h-[15%] rounded-t-md border-x border-t border-current" />
      <div className="absolute inset-x-0 top-1/2 border-t border-current" />
      <div className="absolute left-1/2 top-1/2 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-current" />
    </div>
  );
}
