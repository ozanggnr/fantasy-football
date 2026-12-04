import { Link } from '@tanstack/react-router';
import { SQUAD_SIZE } from '@ffp/shared';
import { errorMessage } from '../lib/api';
import { useLineup, useSquads } from '../lib/queries';
import { useLeagueContext } from '../lib/use-league';
import { ClubEditor } from '../components/ClubEditor';
import { Empty, ErrorNote, PageLoading } from '../components/ui';

/** My Club: the pitch. Needs a full squad before there is anything to arrange. */
export function Club() {
  const { leagueId, me } = useLeagueContext();
  const lineup = useLineup(leagueId);
  const squads = useSquads(leagueId);

  if (lineup.isPending || squads.isPending) return <PageLoading />;
  if (lineup.isError) return <ErrorNote message={errorMessage(lineup.error)} onRetry={() => void lineup.refetch()} />;
  if (squads.isError) return <ErrorNote message={errorMessage(squads.error)} onRetry={() => void squads.refetch()} />;

  const mine = squads.data.find((squad) => squad.userId === me?.id);
  const players = mine?.players ?? [];

  if (players.length < SQUAD_SIZE) {
    return (
      <Empty
        title={`${players.length} of ${SQUAD_SIZE} players`}
        hint="Build your squad in the Market first: 2 goalkeepers, 5 defenders, 5 midfielders, 3 forwards."
        action={
          <Link
            to="/leagues/$leagueId/market"
            params={{ leagueId: String(leagueId) }}
            className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-flood px-5 text-sm font-bold text-flood-ink"
          >
            Go to Market
          </Link>
        }
      />
    );
  }

  // Remount when the server copy changes so the editor starts from what was saved.
  const version = `${lineup.data.source}-${lineup.data.lineup?.confirmedAt ?? 'draft'}-${lineup.dataUpdatedAt}`;
  return <ClubEditor key={version} leagueId={leagueId} squad={players} state={lineup.data} />;
}
