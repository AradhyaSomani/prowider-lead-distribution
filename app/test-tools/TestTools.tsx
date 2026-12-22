'use client';
import { useState, type FormEvent } from 'react';
import { api, usePolling, type ApiError } from '@/lib/client';
import type { TestState } from '@/lib/testTools';
import { Panel } from './Panel';

export function TestTools() {
  const { data, error, refresh } = usePolling<TestState>('/api/test-tools/state');
  if (error?.status === 401) return <Login onDone={refresh} />;
  if (!data) return <p>{error ? error.message : 'Loading…'}</p>;
  return (
    <>
      {error && <p className="field-error" role="alert">{error.message}</p>}
      <Panel state={data} refresh={refresh} />
    </>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await api('/api/test-tools/session', { password: new FormData(event.currentTarget).get('password') });
      onDone();
    } catch (cause) {
      setError((cause as ApiError).message);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>Test tools</h1>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <button type="submit">Log in</button>
    </form>
  );
}
