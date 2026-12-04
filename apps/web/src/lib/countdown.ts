import { useEffect, useState } from 'react';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const two = (n: number): string => String(n).padStart(2, '0');

/** "02:14:33" inside the last day, "3d 05h" before that, "Locked" once the time is up. */
export function formatCountdown(msLeft: number): string {
  if (msLeft <= 0) return 'Locked';
  if (msLeft >= DAY_MS) {
    const days = Math.floor(msLeft / DAY_MS);
    const hours = Math.floor((msLeft % DAY_MS) / HOUR_MS);
    return `${days}d ${two(hours)}h`;
  }
  const hours = Math.floor(msLeft / HOUR_MS);
  const minutes = Math.floor((msLeft % HOUR_MS) / MINUTE_MS);
  const seconds = Math.floor((msLeft % MINUTE_MS) / SECOND_MS);
  return `${two(hours)}:${two(minutes)}:${two(seconds)}`;
}

export interface Countdown {
  label: string;
  locked: boolean;
}

/** Ticks once a second toward an ISO timestamp. No target means nothing to count to. */
export function useCountdown(target: string | null | undefined): Countdown | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, [target]);

  if (!target) return null;
  const msLeft = new Date(target).getTime() - now;
  return { label: formatCountdown(msLeft), locked: msLeft <= 0 };
}
