import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, errorMessage } from '../lib/api';
import { keys } from '../lib/queries';
import type { User } from '../lib/types';
import { Button, Field } from '../components/ui';

type Mode = 'login' | 'register';

/** Sign in or create an account. Server messages are friendly already; show them as they come. */
export function Login() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const submit = useMutation({
    mutationFn: () => api.post<{ user: User }>(`/auth/${mode}`, { username: username.trim().toLowerCase(), password }),
    onSuccess: ({ user }) => queryClient.setQueryData(keys.me, user),
  });

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    submit.mutate();
  };

  const error = submit.error ? errorMessage(submit.error) : undefined;
  const fieldError = submit.error instanceof ApiError && submit.error.code === 'invalid_input' ? error : undefined;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-5 py-10">
      <header className="space-y-2">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.3em] text-flood">Matchday</p>
        <h1 className="font-display text-5xl font-extrabold uppercase leading-none">Fantasy league</h1>
        <p className="text-sm text-muted">Pick your fifteen. Beat your friends.</p>
      </header>

      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field
          label="Username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          hint="3 to 20 letters, numbers or _"
          error={fieldError}
        />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          hint={mode === 'register' ? 'At least 8 characters' : undefined}
        />
        {error && !fieldError ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" busy={submit.isPending} className="w-full">
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </Button>
      </form>

      <button
        type="button"
        className="min-h-11 text-sm text-muted underline-offset-4 hover:text-text hover:underline"
        onClick={() => {
          submit.reset();
          setMode(mode === 'login' ? 'register' : 'login');
        }}
      >
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
    </main>
  );
}
