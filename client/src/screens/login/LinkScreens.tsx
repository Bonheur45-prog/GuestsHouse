import { email as emailSchema } from '../../contracts';
import { useState, type FormEvent } from 'react';
import { Banner, Button, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import s from './Login.module.css';

/** The page an emailed link opens: /welcome (invitation) or /reset (forgotten password). */
export function linkFromAddress(): { kind: 'welcome' | 'reset'; token: string } | null {
  const path = window.location.pathname;
  if (path !== '/welcome' && path !== '/reset') return null;
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  return { kind: path === '/welcome' ? 'welcome' : 'reset', token };
}

export function ChoosePasswordScreen({ kind, token }: { kind: 'welcome' | 'reset'; token: string }) {
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(
    token ? null : 'This link is not complete. Open it again from the email.',
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next.length < 8) return setError('Your password needs at least 8 characters.');
    if (next !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    const res = await api.post('/api/auth/link', { token, password: next });
    setBusy(false);
    if (!res.ok) return setError(res.fields?.password ?? res.error);
    setDone(true);
  }

  const toLogin = () => window.location.replace('/');

  return (
    <main className={s.formSide} style={{ minHeight: '100vh' }}>
      {done ? (
        <div className={s.form}>
          <h2>Your password is saved</h2>
          <p style={{ color: 'var(--text-muted)' }}>Log in with your email and the password you just chose.</p>
          <Button variant="primary" block onClick={toLogin}>
            Log in
          </Button>
        </div>
      ) : (
        <form className={s.form} onSubmit={submit} noValidate>
          <h2>{kind === 'welcome' ? 'Welcome to GuestsHouse' : 'Choose a new password'}</h2>
          <p style={{ color: 'var(--text-muted)' }}>
            {kind === 'welcome'
              ? 'Choose the password you will log in with. Nobody else, not even your manager, should know it.'
              : 'You are logged out on every device once it is saved.'}
          </p>
          {error ? <Banner tone="error">{error}</Banner> : null}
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
          <Button type="submit" variant="primary" block busy={busy} disabled={!token}>
            Save my password
          </Button>
          <Button variant="ghost" onClick={toLogin}>
            Back to log in
          </Button>
        </form>
      )}
    </main>
  );
}

/** "Forgot password?" on the login screen: the same answer whether or not the address is known. */
export function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [address, setAddress] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const checked = emailSchema.safeParse(address);
    if (!checked.success) return setError('Type the email address you log in with.');
    setBusy(true);
    const res = await api.post('/api/auth/forgot', { email: checked.data });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setSent(true);
  }

  if (sent) {
    return (
      <div className={s.form}>
        <h2>Check your email</h2>
        <p style={{ color: 'var(--text-muted)' }}>
          If {address.trim()} has a GuestsHouse account, an email with a link is on its way. The link works for one
          hour. Nothing came? Look in spam, or ask your manager to set a password for you.
        </p>
        <Button variant="primary" block onClick={onBack}>
          Back to log in
        </Button>
      </div>
    );
  }
  return (
    <form className={s.form} onSubmit={submit} noValidate>
      <h2>Forgot your password?</h2>
      <p style={{ color: 'var(--text-muted)' }}>We email you a link to choose a new one.</p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Email"
        type="email"
        autoComplete="email"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
      />
      <Button type="submit" variant="primary" block busy={busy}>
        Email me a link
      </Button>
      <Button variant="ghost" onClick={onBack}>
        Back to log in
      </Button>
    </form>
  );
}
