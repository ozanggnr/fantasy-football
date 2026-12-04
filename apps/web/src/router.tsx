import { Outlet, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from './lib/api';
import { meQuery } from './lib/queries';
import { Toaster } from './lib/toast';
import { ErrorNote, PageLoading } from './components/ui';
import { Admin } from './routes/Admin';
import { Club } from './routes/Club';
import { LeagueLayout } from './routes/LeagueLayout';
import { Leagues } from './routes/Leagues';
import { Login } from './routes/Login';
import { Market } from './routes/Market';
import { Table } from './routes/Table';
import { Trades } from './routes/Trades';

/** Signed-out visitors see the login screen wherever they land; everyone else gets the app. */
function Root() {
  const me = useQuery(meQuery);
  let screen: React.ReactNode;
  if (me.isPending) screen = <PageLoading />;
  else if (me.isError && !(me.error instanceof ApiError && me.error.status === 401)) {
    screen = (
      <main className="mx-auto max-w-md p-4">
        <ErrorNote message="Cannot reach the server. Check your connection." onRetry={() => void me.refetch()} />
      </main>
    );
  } else if (!me.data) screen = <Login />;
  else screen = <Outlet />;
  return (
    <>
      {screen}
      <Toaster />
    </>
  );
}

const rootRoute = createRootRoute({ component: Root });

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Leagues });

const leagueRoute = createRoute({ getParentRoute: () => rootRoute, path: 'leagues/$leagueId', component: LeagueLayout });

const leagueIndexRoute = createRoute({
  getParentRoute: () => leagueRoute,
  path: '/',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/leagues/$leagueId/club', params: { leagueId: params.leagueId } });
  },
});

const clubRoute = createRoute({ getParentRoute: () => leagueRoute, path: 'club', component: Club });
const marketRoute = createRoute({ getParentRoute: () => leagueRoute, path: 'market', component: Market });
const tradesRoute = createRoute({ getParentRoute: () => leagueRoute, path: 'trades', component: Trades });
const tableRoute = createRoute({ getParentRoute: () => leagueRoute, path: 'table', component: Table });
const adminRoute = createRoute({ getParentRoute: () => leagueRoute, path: 'admin', component: Admin });

const routeTree = rootRoute.addChildren([
  indexRoute,
  leagueRoute.addChildren([leagueIndexRoute, clubRoute, marketRoute, tradesRoute, tableRoute, adminRoute]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
