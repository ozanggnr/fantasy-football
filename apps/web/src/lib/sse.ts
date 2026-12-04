import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from './toast';

const MESSAGES: Readonly<Record<string, string>> = {
  trade_offer_received: 'New trade offer for you',
  trade_accepted: 'Trade accepted: squads updated',
  trade_rejected: 'Your trade offer was rejected',
  trade_cancelled: 'A trade offer was withdrawn',
};

interface LiveEvent {
  leagueId: number;
  offerId: number;
}

/**
 * Keep the app fresh while it is open. The server only sends hints ("something changed in league 3"),
 * so each event refreshes that league's queries. The browser reconnects by itself after a drop.
 */
export function useLiveEvents(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const source = new EventSource('/api/events');
    const listeners = Object.entries(MESSAGES).map(([type, message]) => {
      const listener = (event: MessageEvent<string>): void => {
        const data = JSON.parse(event.data) as LiveEvent;
        void queryClient.invalidateQueries({ queryKey: ['league', data.leagueId] });
        toast(message, 'info');
      };
      source.addEventListener(type, listener as EventListener);
      return [type, listener] as const;
    });
    const onInjury = (event: MessageEvent<string>): void => {
      const data = JSON.parse(event.data) as { leagueId: number; players: string[] };
      void queryClient.invalidateQueries({ queryKey: ['league', data.leagueId] });
      toast(`Injury doubt before the next matchday: ${data.players.join(', ')}`, 'error');
    };
    source.addEventListener('player_injured', onInjury as EventListener);
    return () => {
      for (const [type, listener] of listeners) source.removeEventListener(type, listener as EventListener);
      source.removeEventListener('player_injured', onInjury as EventListener);
      source.close();
    };
  }, [queryClient]);
}
