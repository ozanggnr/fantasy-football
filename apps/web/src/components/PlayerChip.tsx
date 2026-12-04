import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import type { Player } from '../lib/types';
import { PlayerAvatar } from './PlayerAvatar';

export type ChipState = 'idle' | 'target' | 'blocked';

interface PlayerChipProps {
  /** `pitch:3` or `bench:1`: also the drag and drop id. */
  slotId: string;
  player: Player | undefined;
  isCaptain?: boolean;
  isVice?: boolean;
  selected?: boolean;
  state?: ChipState;
  disabled?: boolean;
  /** Bench priority shown as a small number. */
  priority?: number;
  onTap: () => void;
}

const POSITION_NAME = { GK: 'goalkeeper', DEF: 'defender', MID: 'midfielder', FWD: 'forward' } as const;

const MAX_LABEL_CHARS = 11;

/** "Bukayo Saka" -> "Saka". Surnames are what managers recognise. */
export function surname(name: string): string {
  const last = name.trim().split(/\s+/).at(-1) ?? name;
  return last.length > MAX_LABEL_CHARS ? `${last.slice(0, MAX_LABEL_CHARS - 1)}…` : last;
}


const STATE_CLASS: Readonly<Record<ChipState, string>> = {
  idle: '',
  target: 'ring-2 ring-flood ring-offset-2 ring-offset-transparent',
  blocked: 'opacity-40',
};

/** One tappable, draggable player: a coloured shirt, a surname, and a C or V when he leads the team. */
export function PlayerChip({ slotId, player, isCaptain, isVice, selected, state = 'idle', disabled, priority, onTap }: PlayerChipProps) {
  const drag = useDraggable({ id: slotId, disabled: disabled || !player });
  const drop = useDroppable({ id: slotId });
  const setRefs = (node: HTMLElement | null): void => {
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  };

  if (!player) {
    return <div ref={drop.setNodeRef} className="size-12 rounded-full border border-dashed border-white/30" aria-label="Empty slot" />;
  }

  const role = isCaptain ? ', captain' : isVice ? ', vice-captain' : '';
  return (
    <button
      ref={setRefs}
      type="button"
      {...drag.listeners}
      {...drag.attributes}
      disabled={disabled}
      aria-pressed={selected ?? false}
      onClick={onTap}
      style={{ transform: CSS.Translate.toString(drag.transform), touchAction: 'manipulation' }}
      className={`relative flex w-[76px] flex-col items-center gap-1 rounded-xl py-1 transition-opacity ${drag.isDragging ? 'z-30 scale-110' : ''} ${STATE_CLASS[state]}`}
    >
      {/* The button's name is this text; the drawn copy below is for eyes only. */}
      <span className="sr-only">{`${player.name}, ${POSITION_NAME[player.position]}${player.number === null ? '' : `, number ${player.number}`}${role}${player.injury ? `, doubtful: ${player.injury}` : ''}`}</span>
      <span aria-hidden="true" className="contents">
      <PlayerAvatar
        player={player}
        size="size-14"
        className={`${selected ? 'ring-flood' : 'ring-white/25'} ${over(drop.isOver)}`}
      >
        {isCaptain || isVice ? (
          <span className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-flood text-[11px] font-extrabold text-flood-ink ring-2 ring-ink">
            {isCaptain ? 'C' : 'V'}
          </span>
        ) : null}
        {player.injury ? (
          <span
            title={player.injury}
            className="absolute -bottom-1 -right-1 grid size-5 place-items-center rounded-full bg-red-600 text-[11px] font-extrabold text-white ring-2 ring-ink"
          >
            !
          </span>
        ) : null}
        {priority ? (
          <span className="absolute -left-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-ink text-[11px] font-bold text-text ring-1 ring-white/30">
            {priority}
          </span>
        ) : null}
      </PlayerAvatar>
      <span className="max-w-full truncate rounded-md bg-ink/70 px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-text">{surname(player.name)}</span>
      </span>
    </button>
  );
}

const over = (isOver: boolean): string => (isOver ? 'scale-110 ring-flood' : '');
