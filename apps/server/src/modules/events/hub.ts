export interface ServerEvent {
  type: string;
  leagueId: number;
  [detail: string]: unknown;
}

export type EventListener = (event: ServerEvent) => void;

/**
 * In-process fan-out of server events to connected clients, keyed by user.
 * Single Node process by design (see ADR 0001), so no broker is needed. Events are hints to refetch:
 * a client that was offline simply loads current state, nothing is replayed.
 */
export class EventHub {
  private readonly listeners = new Map<number, Set<EventListener>>();

  /** Register a connection for a user. Returns the function that removes it. */
  subscribe(userId: number, listener: EventListener): () => void {
    const set = this.listeners.get(userId) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(userId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.listeners.get(userId) === set) this.listeners.delete(userId);
    };
  }

  /** Send to every connection of each addressed user. One broken connection never blocks the rest. */
  publish(userIds: readonly number[], event: ServerEvent): void {
    for (const userId of new Set(userIds)) {
      for (const listener of [...(this.listeners.get(userId) ?? [])]) {
        try {
          listener(event);
        } catch {
          // A dead socket is cleaned up by its own close handler.
        }
      }
    }
  }

  connections(userId: number): number {
    return this.listeners.get(userId)?.size ?? 0;
  }
}
