import { useState, type ReactNode } from 'react';
import type { Player } from '../lib/types';
import { POSITION_STYLE } from './ui';

/** Two letters for the shirt: first and last initial, or the first two letters of a single name. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const letters = parts.length > 1 ? `${parts[0]?.[0] ?? ''}${parts.at(-1)?.[0] ?? ''}` : (parts[0] ?? '').slice(0, 2);
  return letters.toUpperCase();
}

interface PlayerAvatarProps {
  player: Pick<Player, 'name' | 'position' | 'photoUrl' | 'number'>;
  /** Tailwind size classes, e.g. `size-12`. */
  size?: string;
  /** Extra classes on the disc (rings, scale). */
  className?: string;
  /** Badges placed on the corners (captain, bench order). The shirt number sits bottom right. */
  children?: ReactNode;
}

/**
 * A round portrait ringed in the position colour. Falls back to initials when there is no photo or it fails
 * to load, so a broken image never leaves a blank disc. The shirt number sits on the lower right.
 */
export function PlayerAvatar({ player, size = 'size-12', className = '', children }: PlayerAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = player.photoUrl !== null && player.photoUrl !== failedUrl;
  const colour = POSITION_STYLE[player.position];

  return (
    <span className={`relative grid shrink-0 place-items-center rounded-full font-display text-lg font-bold text-ink shadow-md ring-2 ${colour.bg} ${size} ${className}`}>
      {showPhoto ? (
        <img
          src={player.photoUrl ?? undefined}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedUrl(player.photoUrl)}
          className="size-full rounded-full object-cover object-top"
        />
      ) : (
        initials(player.name)
      )}
      {player.number !== null ? (
        <span className="absolute -bottom-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-[11px] font-bold leading-none text-text ring-1 ring-white/30">
          {player.number}
        </span>
      ) : null}
      {children}
    </span>
  );
}
