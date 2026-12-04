import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { toast } from '../lib/toast';
import { useLeagueContext } from '../lib/use-league';
import { Button, Card, Empty } from '../components/ui';

function useAdminPost(path: string, done: string) {
  return useMutation({
    mutationFn: () => api.post(path),
    onSuccess: () => toast(done, 'success'),
    onError: (error) => toast(errorMessage(error), 'error'),
  });
}

function SyncCard({ title, hint, path, done }: { title: string; hint: string; path: string; done: string }) {
  const run = useAdminPost(path, done);
  return (
    <Card className="flex items-center justify-between gap-3">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-xs text-muted">{hint}</p>
      </div>
      <Button busy={run.isPending} onClick={() => run.mutate()}>
        Run
      </Button>
    </Card>
  );
}

function FixtureTools() {
  const [fixtureId, setFixtureId] = useState('');
  const id = Number(fixtureId);
  const valid = Number.isInteger(id) && id > 0;
  const sync = useAdminPost(`/admin/fixtures/${id}/sync-stats`, 'Stats synced and matchday rescored');
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Fixture stats</h3>
      <p className="text-xs text-muted">Pull one fixture's stats again. Matchday points are recalculated afterwards.</p>
      <div className="flex gap-2">
        <input
          inputMode="numeric"
          value={fixtureId}
          onChange={(e) => setFixtureId(e.target.value.replace(/\D/g, ''))}
          placeholder="Fixture id"
          aria-label="Fixture id"
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-ink px-3 text-base focus:border-flood"
        />
        <Button busy={sync.isPending} disabled={!valid} onClick={() => sync.mutate()}>
          Sync
        </Button>
      </div>
    </Card>
  );
}

/** League admin tools. Server decides who may use them; this screen only hides them from everyone else. */
export function Admin() {
  const { isAdmin, league } = useLeagueContext();

  if (!isAdmin) return <Empty title="Admins only" hint="Ask the league creator if something needs fixing." />;

  return (
    <div className="space-y-4">
      {league.data?.inviteCode ? (
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Invite code</p>
          <p className="select-all font-mono text-3xl font-bold tracking-[0.25em] text-flood">{league.data.inviteCode}</p>
          <p className="text-xs text-muted">
            {league.data.memberCount}/{league.data.maxManagers} managers have joined.
          </p>
        </Card>
      ) : null}
      <SyncCard title="Sync fixtures" hint="Fetch the schedule from API-Football." path="/admin/sync/fixtures" done="Fixtures synced" />
      <SyncCard title="Sync players" hint="Fetch squads and positions." path="/admin/sync/players" done="Players synced" />
      <FixtureTools />
    </div>
  );
}
