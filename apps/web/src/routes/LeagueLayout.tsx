import { Link, Outlet } from '@tanstack/react-router';
import { useCountdown } from '../lib/countdown';
import { errorMessage } from '../lib/api';
import { useLineup } from '../lib/queries';
import { useLiveEvents } from '../lib/sse';
import { useLeagueContext } from '../lib/use-league';
import { ErrorNote, PageLoading } from '../components/ui';

interface Tab {
  to: '/leagues/$leagueId/club' | '/leagues/$leagueId/market' | '/leagues/$leagueId/trades' | '/leagues/$leagueId/table' | '/leagues/$leagueId/admin';
  label: string;
  icon: string;
}

const TABS: readonly Tab[] = [
  { to: '/leagues/$leagueId/club', label: 'Club', icon: 'M12 3l8 4v5c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V7z' },
  { to: '/leagues/$leagueId/market', label: 'Market', icon: 'M4 7h16l-1.5 11h-13zM9 7a3 3 0 016 0' },
  { to: '/leagues/$leagueId/trades', label: 'Trades', icon: 'M7 7h12l-3-3m3 3l-3 3M17 17H5l3-3m-3 3l3 3' },
  { to: '/leagues/$leagueId/table', label: 'Table', icon: 'M5 20V10m7 10V4m7 16v-7' },
];

const ADMIN_TAB: Tab = { to: '/leagues/$leagueId/admin', label: 'Admin', icon: 'M12 8a4 4 0 100 8 4 4 0 000-8zm0-5v3m0 12v3M3 12h3m12 0h3' };

/** Scoreboard-style clock to the next lineup lock. */
function LockClock({ leagueId }: { leagueId: number }) {
  const lineup = useLineup(leagueId);
  const matchday = lineup.data?.matchday ?? null;
  const countdown = useCountdown(matchday?.lockAt);
  if (!matchday || !countdown) return <span className="text-xs text-muted">No matchday yet</span>;
  return (
    <div className="text-right" aria-label={`${matchday.round}: ${countdown.locked ? 'lineups locked' : `locks in ${countdown.label}`}`}>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted">{matchday.round}</p>
      <p
        className={`rounded-md bg-black px-2 font-mono text-lg font-bold leading-6 tabular-nums ${countdown.locked ? 'text-danger' : 'text-flood'}`}
      >
        {countdown.label}
      </p>
    </div>
  );
}

function TabBar({ isAdmin, leagueId }: { isAdmin: boolean; leagueId: number }) {
  const tabs = isAdmin ? [...TABS, ADMIN_TAB] : TABS;
  return (
    <nav
      aria-label="League"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto flex max-w-2xl">
        {tabs.map((tab) => (
          <li key={tab.to} className="flex-1">
            <Link
              to={tab.to}
              params={{ leagueId: String(leagueId) }}
              className="flex min-h-[3.75rem] flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted transition"
              activeProps={{ className: 'text-flood', 'aria-current': 'page' }}
            >
              <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={tab.icon} />
              </svg>
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function LeagueLayout() {
  const { leagueId, league, myMember, isAdmin } = useLeagueContext();
  useLiveEvents();

  if (league.isPending) return <PageLoading />;
  if (league.isError) {
    return (
      <main className="mx-auto max-w-md space-y-4 p-4">
        <ErrorNote message={errorMessage(league.error)} onRetry={() => void league.refetch()} />
        <Link to="/" className="inline-flex min-h-11 items-center text-sm text-flood">
          Back to your leagues
        </Link>
      </main>
    );
  }

  return (
    <div className="mx-auto min-h-dvh max-w-2xl pb-[calc(5rem+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-ink/95 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
        <div className="min-w-0">
          <Link to="/" className="text-[10px] font-semibold uppercase tracking-widest text-muted hover:text-text">
            ‹ Leagues
          </Link>
          <h1 className="truncate font-display text-2xl font-bold uppercase leading-tight">{myMember?.teamName ?? league.data.name}</h1>
        </div>
        <LockClock leagueId={leagueId} />
      </header>
      <main className="space-y-4 px-4 py-4">
        <Outlet />
      </main>
      <TabBar isAdmin={isAdmin} leagueId={leagueId} />
    </div>
  );
}
