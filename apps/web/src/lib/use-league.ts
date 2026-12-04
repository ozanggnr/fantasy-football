import { useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { meQuery, useLeague } from './queries';

/** The league id from the URL. Routes under /leagues/$leagueId always have one. */
export function useLeagueId(): number {
  const { leagueId } = useParams({ strict: false });
  return Number(leagueId);
}

/** The signed-in user. The root gate guarantees one before any league screen renders. */
export function useMe() {
  return useQuery(meQuery).data;
}

/** The league plus what the signed-in user is in it. */
export function useLeagueContext() {
  const leagueId = useLeagueId();
  const league = useLeague(leagueId);
  const me = useMe();
  const myMember = league.data?.members.find((member) => member.userId === me?.id);
  return { leagueId, league, me, myMember, isAdmin: league.data?.isAdmin ?? false };
}
