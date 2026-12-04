import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';

type Kind = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  kind: Kind;
  message: string;
}

const VISIBLE_MS = 4000;
const MAX_TOASTS = 3;

let items: readonly ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function publish(next: readonly ToastItem[]): void {
  items = next;
  for (const listener of listeners) listener();
}

/** Show a short message. Safe to call from anywhere, including query callbacks. */
export function toast(message: string, kind: Kind = 'info'): void {
  const id = nextId++;
  publish([...items, { id, kind, message }].slice(-MAX_TOASTS));
  setTimeout(() => publish(items.filter((item) => item.id !== id)), VISIBLE_MS);
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const accent: Record<Kind, string> = {
  info: 'border-line',
  success: 'border-ok',
  error: 'border-danger',
};

export function Toaster() {
  const current = useSyncExternalStore(subscribe, () => items);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex flex-col items-center gap-2 px-4"
    >
      <AnimatePresence>
        {current.map((item) => (
          <motion.div
            key={item.id}
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            role={item.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto w-full max-w-md rounded-xl border bg-panel-2 px-4 py-3 text-sm shadow-lg ${accent[item.kind]}`}
          >
            {item.message}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
