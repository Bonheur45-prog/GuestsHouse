import { useState, type FormEvent } from 'react';
import { Banner, Button, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import s from './Login.module.css';

/** Someone logging in with the first password their manager gave them chooses their own. */
export function ChangePasswordScreen({ name }: { name: string }) {
  const session = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next.length < 8) return setError('Your new password needs at least 8 characters.');
    if (next !== again) return setError('The two new passwords are not the same.');
    setBusy(true);
    const res = await api.post('/api/me/password', { currentPassword: current, newPassword: next });
    setBusy(false);
    if (!res.ok) return setError(res.fields?.currentPassword ?? res.error);
    await session.reload();
  }
  return (
    <main className={s.formSide} style={{ minHeight: '100vh' }}>
      <form className={s.form} onSubmit={submit} noValidate>
        <h2>Welcome, {name.split(' ')[0]}</h2>
        <p style={{ color: 'var(--text-muted)' }}>
          Choose your own password. Nobody else, not even your manager, should know it.
        </p>
        {error ? <Banner tone="error">{error}</Banner> : null}
        <TextField
          label="Password you were given"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <TextField
          label="New password again"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        <Button type="submit" variant="primary" block busy={busy}>
          Save my password
        </Button>
        <Button variant="ghost" onClick={() => void session.logout(true)}>
          Log out
        </Button>
      </form>
    </main>
  );
}
