import type { Slot } from '../lib/lineup-edit';
import type { Player } from '../lib/types';
import { PlayerChip, type ChipState } from './PlayerChip';
import { slotId } from './Pitch';

interface BenchProps {
  players: ReadonlyArray<Player | undefined>;
  selected: Slot | null;
  targets: ReadonlySet<string>;
  active: boolean;
  disabled: boolean;
  onTap: (slot: Slot) => void;
}

/** The four substitutes in the order they come on when a starter does not play. */
export function Bench({ players, selected, targets, active, disabled, onTap }: BenchProps) {
  return (
    <section aria-label="Substitutes" className="rounded-2xl border border-line bg-panel px-2 pb-2 pt-3">
      <div className="mb-1 flex items-baseline justify-between px-2">
        <h3 className="font-display text-sm font-semibold uppercase tracking-widest text-muted">Substitutes</h3>
        <span className="text-[11px] text-muted">first in line on the left</span>
      </div>
      <div className="flex items-center justify-around">
        {players.map((player, index) => {
          const slot: Slot = { zone: 'bench', index };
          const id = slotId(slot);
          const isSelected = selected?.zone === 'bench' && selected.index === index;
          const state: ChipState = isSelected || !active ? 'idle' : targets.has(id) ? 'target' : 'blocked';
          return (
            <PlayerChip
              key={id}
              slotId={id}
              player={player}
              priority={index + 1}
              selected={isSelected}
              state={state}
              disabled={disabled}
              onTap={() => onTap(slot)}
            />
          );
        })}
      </div>
    </section>
  );
}
