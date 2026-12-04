import { useState, type FormEvent } from 'react';
import { INVITE_CODE_LENGTH } from '@ffp/shared';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { keys, useLeagues } from '../lib/queries';
import type { League } from '../lib/types';
import { Button, Card, Empty, ErrorNote, Field, ManagerDot, PageLoading } from '../components/ui';
import { LogoutButton } from '../components/LogoutButton';

const DEFAULT_COLOR = '#d4ff3f';

interface TeamFormProps {
  title: string;
  submitLabel: string;
  extra: React.ReactNode;
  onSubmit: (values: { teamName: string; color: string }) => void;
  busy: boolean;
  error: string | undefined;
}

function TeamForm({ title, submitLabel, extra, onSubmit, busy, error }: TeamFormProps) {
  const [teamName, setTeamName] = useState('');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const handle = (event: FormEvent): void => {
    event.preventDefault();
    onSubmit({ teamName: teamName.trim(), color });
  };
  return (
    <form onSubmit={handle} className="space-y-3" noValidate>
      <h2 className="font-display text-xl font-bold uppercase tracking-wide">{title}</h2>
      {extra}
      <Field label="Your team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={30} />
      <div className="flex items-center gap-3">
        <label htmlFor="team-color" className="text-xs font-medium uppercase tracking-wide text-muted">
          Team colour
        </label>
        <input
          id="team-color"
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          className="size-11 cursor-pointer rounded-xl border border-line bg-ink p-1"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" busy={busy} className="w-full">
        {submitLabel}
      </Button>
    </form>
  );
}

function CreateLeague({ onDone }: { onDone: (league: League) => void }) {
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: (values: { teamName: string; color: string }) =>
      api.post<{ league: League }>('/leagues', { name: name.trim(), ...values }),
    onSuccess: ({ league }) => onDone(league),
  });
  return (
    <Card>
      <TeamForm
        title="Start a league"
        submitLabel="Create league"
        extra={<Field label="League name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />}
        onSubmit={(values) => create.mutate(values)}
        busy={create.isPending}
        error={create.error ? errorMessage(create.error) : undefined}
      />
    </Card>
  );
}

function JoinLeague({ onDone }: { onDone: (league: League) => void }) {
  const [inviteCode, setInviteCode] = useState('');
  const join = useMutation({
    mutationFn: (values: { teamName: string; color: string }) =>
      api.post<{ league: League }>('/leagues/join', { inviteCode: inviteCode.trim().toUpperCase(), ...values }),
    onSuccess: ({ league }) => onDone(league),
  });
  return (
    <Card>
      <TeamForm
        title="Join with a code"
        submitLabel="Join league"
        extra={
          <Field
            label="Invite code"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
            maxLength={INVITE_CODE_LENGTH}
            autoCapitalize="characters"
            className="font-mono tracking-widest"
          />
        }
        onSubmit={(values) => join.mutate(values)}
        busy={join.isPending}
        error={join.error ? errorMessage(join.error) : undefined}
      />
    </Card>
  );
}

function LeagueCard({ league }: { league: League }) {
  return (
    <Link
      to="/leagues/$leagueId/club"
      params={{ leagueId: String(league.id) }}
      className="block rounded-2xl border border-line bg-panel p-4 transition hover:border-flood active:scale-[0.99]"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-2xl font-bold uppercase leading-tight">{league.name}</h3>
        <span className="shrink-0 text-xs text-muted">
          {league.memberCount}/{league.maxManagers} managers
        </span>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        {league.members.map((member) => (
          <li key={member.userId} className="flex items-center gap-1.5">
            <ManagerDot color={member.color} />
            {member.teamName}
          </li>
        ))}
      </ul>
    </Link>
  );
}

/** The signed-in home: every league you manage in, plus ways to start or join one. */
export function Leagues() {
  const leagues = useLeagues();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const open = (league: League): void => {
    void queryClient.invalidateQueries({ queryKey: keys.leagues });
    void navigate({ to: '/leagues/$leagueId/club', params: { leagueId: String(league.id) } });
  };

  return (
    <main className="mx-auto max-w-md space-y-5 px-4 pb-16 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <h1 className="font-display text-4xl font-extrabold uppercase">Your leagues</h1>
        <LogoutButton />
      </header>

      {leagues.isPending ? <PageLoading /> : null}
      {leagues.isError ? <ErrorNote message={errorMessage(leagues.error)} onRetry={() => void leagues.refetch()} /> : null}
      {leagues.data?.length === 0 ? (
        <Empty title="No leagues yet" hint="Start one for your friends, or join with the code you were sent." />
      ) : null}
      {leagues.data?.map((league) => <LeagueCard key={league.id} league={league} />)}

      <CreateLeague onDone={open} />
      <JoinLeague onDone={open} />
    </main>
  );
}
