import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { useMatchdayTable, useStandings } from '../lib/queries';
import { useLeagueContext } from '../lib/use-league';
import type { MatchdayTableRow, PlayerScore } from '../lib/types';
import { Empty, ErrorNote, PageLoading, PositionBadge } from '../components/ui';

const ROLE_LABEL: Readonly<Record<PlayerScore['role'], string>> = {
  starter: '',
  sub_in: 'came on',
  sub_out: 'replaced',
  bench: 'bench',
};

function Breakdown({ row }: { row: MatchdayTableRow }) {
  const { breakdown } = row;
  if (breakdown.noLineup) return <p className="px-3 py-2 text-sm text-muted">No lineup was set. 0 points.</p>;
  return (
    <ul className="divide-y divide-line/60">
      {breakdown.players.map((player) => (
        <li key={player.playerId} className={`flex items-center gap-2 px-3 py-2 text-sm ${player.role === 'bench' || player.role === 'sub_out' ? 'opacity-50' : ''}`}>
          <PositionBadge position={player.position} />
          <span className="min-w-0 flex-1 truncate">
            {player.name}
            {player.playerId === breakdown.captainId ? <b className="ml-1 text-flood">C</b> : null}
            {ROLE_LABEL[player.role] ? <span className="ml-1 text-xs text-muted">{ROLE_LABEL[player.role]}</span> : null}
            {player.overridden ? <span className="ml-1 text-xs text-gk">edited</span> : null}
          </span>
          <span className="font-mono font-bold tabular-nums">{player.points}</span>
        </li>
      ))}
    </ul>
  );
}

function MatchdayDetail({ leagueId, matchdayId }: { leagueId: number; matchdayId: number }) {
  const table = useMatchdayTable(leagueId, matchdayId);
  const [open, setOpen] = useState<number | null>(null);
  if (table.isPending) return <PageLoading />;
  if (table.isError) return <ErrorNote message={errorMessage(table.error)} onRetry={() => void table.refetch()} />;
  return (
    <ol className="space-y-2">
      {table.data.table.map((row) => (
        <li key={row.userId} className="overflow-hidden rounded-xl border border-line bg-panel">
          <button
            type="button"
            aria-expanded={open === row.userId}
            onClick={() => setOpen(open === row.userId ? null : row.userId)}
            className="flex min-h-12 w-full items-center gap-3 px-3 text-left"
          >
            <span className="w-6 font-display text-xl font-bold text-muted">{row.rank}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{row.teamName}</span>
            <span className="font-mono text-lg font-bold tabular-nums text-flood">{row.points}</span>
          </button>
          {open === row.userId ? <Breakdown row={row} /> : null}
        </li>
      ))}
    </ol>
  );
}

/** Season standings, plus every scored matchday with each manager's player-by-player points. */
export function Table() {
  const { leagueId, me } = useLeagueContext();
  const standings = useStandings(leagueId);
  const [picked, setPicked] = useState<number | null>(null);

  if (standings.isPending) return <PageLoading />;
  if (standings.isError) return <ErrorNote message={errorMessage(standings.error)} onRetry={() => void standings.refetch()} />;

  const { standings: rows, scoredMatchdays } = standings.data;
  const matchdayId = picked ?? scoredMatchdays.at(-1)?.id ?? null;

  if (scoredMatchdays.length === 0) {
    return <Empty title="No points yet" hint="The table fills in once the first matchday has finished and been scored." />;
  }

  return (
    <div className="space-y-6">
      <section aria-label="Season table" className="space-y-2">
        <h2 className="font-display text-2xl font-bold uppercase">Season</h2>
        <ol className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.userId}
              className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 ${row.userId === me?.id ? 'border-flood/60 bg-flood/5' : 'border-line bg-panel'}`}
            >
              <span className="w-6 font-display text-2xl font-bold text-muted">{row.rank}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{row.teamName}</span>
                <span className="block text-xs text-muted">
                  {row.matchdaysScored} played{row.lastMatchdayPoints !== null ? ` · last ${row.lastMatchdayPoints}` : ''}
                </span>
              </span>
              <span className="font-mono text-2xl font-bold tabular-nums">{row.total}</span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Matchday" className="space-y-2">
        <h2 className="font-display text-2xl font-bold uppercase">Matchday</h2>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="group" aria-label="Choose matchday">
          {scoredMatchdays.map((matchday) => (
            <button
              key={matchday.id}
              type="button"
              aria-pressed={matchday.id === matchdayId}
              onClick={() => setPicked(matchday.id)}
              className={`min-h-10 shrink-0 rounded-full border px-4 text-sm font-semibold ${matchday.id === matchdayId ? 'border-flood bg-flood/10 text-flood' : 'border-line text-muted'}`}
            >
              {matchday.round}
            </button>
          ))}
        </div>
        {matchdayId !== null ? <MatchdayDetail leagueId={leagueId} matchdayId={matchdayId} /> : null}
      </section>
    </div>
  );
}
