import { describe, expect, it, vi } from 'vitest';
import { EventHub, type ServerEvent } from './hub';

const event: ServerEvent = { type: 'trade_offer_received', leagueId: 1, offerId: 7 };

describe('EventHub', () => {
  it('delivers an event to every connection of an addressed user', () => {
    const hub = new EventHub();
    const first = vi.fn();
    const second = vi.fn();
    hub.subscribe(1, first);
    hub.subscribe(1, second);
    hub.publish([1], event);
    expect(first).toHaveBeenCalledWith(event);
    expect(second).toHaveBeenCalledWith(event);
  });

  it('does not deliver to users who were not addressed', () => {
    const hub = new EventHub();
    const other = vi.fn();
    hub.subscribe(2, other);
    hub.publish([1], event);
    expect(other).not.toHaveBeenCalled();
  });

  it('delivers once to a user addressed twice', () => {
    const hub = new EventHub();
    const listener = vi.fn();
    hub.subscribe(1, listener);
    hub.publish([1, 1], event);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops delivering after unsubscribe and forgets empty users', () => {
    const hub = new EventHub();
    const listener = vi.fn();
    const unsubscribe = hub.subscribe(1, listener);
    expect(hub.connections(1)).toBe(1);
    unsubscribe();
    hub.publish([1], event);
    expect(listener).not.toHaveBeenCalled();
    expect(hub.connections(1)).toBe(0);
  });

  it('keeps delivering to the others when one listener throws', () => {
    const hub = new EventHub();
    const healthy = vi.fn();
    hub.subscribe(1, () => {
      throw new Error('socket closed');
    });
    hub.subscribe(1, healthy);
    expect(() => hub.publish([1], event)).not.toThrow();
    expect(healthy).toHaveBeenCalledWith(event);
  });

  it('is a no-op when nobody is connected', () => {
    expect(() => new EventHub().publish([1, 2], event)).not.toThrow();
  });
});
