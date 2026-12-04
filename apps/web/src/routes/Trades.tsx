import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { isOpenOffer, useSquads, useTrades } from '../lib/queries';
import { toast } from '../lib/toast';
import { useLeagueContext } from '../lib/use-league';
import type { Offer, OfferStatus, Player } from '../lib/types';
import { TradeComposer } from '../components/TradeComposer';
import { Button, Card, Empty, ErrorNote, PageLoading, PositionBadge } from '../components/ui';

const STATUS_LABEL: Readonly<Record<OfferStatus, string>> = {
  pending: 'Waiting',
  accepted: 'Accepted',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
  expired: 'Expired',
  stale: 'No longer possible',
};

const STATUS_TONE: Readonly<Record<OfferStatus, string>> = {
  pending: 'text-gk',
  accepted: 'text-ok',
  rejected: 'text-danger',
  cancelled: 'text-muted',
  expired: 'text-muted',
  stale: 'text-muted',
};

function Side({ label, players }: { label: string; players: Player[] }) {
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted">{label}</p>
      {players.map((player) => (
        <p key={player.id} className="flex items-center gap-1.5 truncate text-sm">
          <PositionBadge position={player.position} />
          <span className="truncate">{player.name}</span>
        </p>
      ))}
    </div>
  );
}

type Action = 'accept' | 'reject' | 'cancel';

function OfferCard({ offer, incoming, leagueId }: { offer: Offer; incoming: boolean; leagueId: number }) {
  const queryClient = useQueryClient();
  const act = useMutation({
    mutationFn: (action: Action) => api.post(`/leagues/${leagueId}/trades/${offer.id}/${action}`),
    onSuccess: (_data, action) => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId] });
      toast(action === 'accept' ? 'Trade done' : 'Offer closed', 'success');
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: ['league', leagueId, 'trades'] });
      toast(errorMessage(error), 'error');
    },
  });
  const open = isOpenOffer(offer.status);
  const other = incoming ? offer.fromTeam : offer.toTeam;

  return (
    <Card className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-semibold">{incoming ? `From ${other}` : `To ${other}`}</p>
        <span className={`text-xs font-semibold uppercase ${STATUS_TONE[offer.status]}`}>{STATUS_LABEL[offer.status]}</span>
      </div>
      <div className="flex gap-4">
        <Side label={incoming ? 'They give' : 'You give'} players={incoming ? offer.receive : offer.give} />
        <Side label={incoming ? 'You give' : 'You get'} players={incoming ? offer.give : offer.receive} />
      </div>
      {offer.message ? <p className="rounded-lg bg-panel-2 px-3 py-2 text-sm italic text-muted">“{offer.message}”</p> : null}
      {open ? (
        <div className="flex gap-2">
          {incoming ? (
            <>
              <Button variant="primary" className="flex-1" busy={act.isPending && act.variables === 'accept'} disabled={act.isPending} onClick={() => act.mutate('accept')}>
                Accept
              </Button>
              <Button variant="danger" busy={act.isPending && act.variables === 'reject'} disabled={act.isPending} onClick={() => act.mutate('reject')}>
                Reject
              </Button>
            </>
          ) : (
            <Button className="flex-1" busy={act.isPending} onClick={() => act.mutate('cancel')}>
              Withdraw
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

function OfferList({ title, offers, incoming, leagueId, empty }: { title: string; offers: Offer[]; incoming: boolean; leagueId: number; empty: string }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="font-display text-xl font-bold uppercase tracking-wide">{title}</h2>
      {offers.length === 0 ? <p className="rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted">{empty}</p> : null}
      {offers.map((offer) => (
        <OfferCard key={offer.id} offer={offer} incoming={incoming} leagueId={leagueId} />
      ))}
    </section>
  );
}

/** Trades: offers to you, offers from you, and a composer. Live updates arrive through the shell's event stream. */
export function Trades() {
  const { leagueId, me } = useLeagueContext();
  const trades = useTrades(leagueId);
  const squads = useSquads(leagueId);
  const [composing, setComposing] = useState(false);

  if (trades.isPending || squads.isPending) return <PageLoading />;
  if (trades.isError) return <ErrorNote message={errorMessage(trades.error)} onRetry={() => void trades.refetch()} />;

  const mine = squads.data?.find((squad) => squad.userId === me?.id);
  const rivals = squads.data?.filter((squad) => squad.userId !== me?.id && squad.players.length > 0) ?? [];
  const inbox = trades.data.filter((offer) => offer.toUserId === me?.id);
  const outbox = trades.data.filter((offer) => offer.fromUserId === me?.id);

  if (composing && mine) {
    return <TradeComposer leagueId={leagueId} mine={mine} rivals={rivals} onDone={() => setComposing(false)} />;
  }

  return (
    <div className="space-y-5">
      {rivals.length === 0 || !mine || mine.players.length === 0 ? (
        <Empty title="Nobody to trade with yet" hint="Offers open up once you and another manager both own players." />
      ) : (
        <Button variant="primary" className="w-full" onClick={() => setComposing(true)}>
          New offer
        </Button>
      )}
      <OfferList title="Received" offers={inbox} incoming leagueId={leagueId} empty="No offers for you." />
      <OfferList title="Sent" offers={outbox} incoming={false} leagueId={leagueId} empty="You have not sent any offers." />
    </div>
  );
}
