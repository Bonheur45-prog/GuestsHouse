import { loginBody, registerBody } from '../../contracts';
import { useState, type FormEvent } from 'react';
import { Mark } from '../../components/AppShell';
import { Banner, Button, TextField } from '../../components/ui';
import { useSession } from '../../lib/session';
import s from './Login.module.css';
import { ForgotPassword } from './LinkScreens';
import { QuickSwitch, useDevicePeople } from './QuickSwitch';

type Mode = 'login' | 'register' | 'forgot';

export function LoginScreen({ reason }: { reason?: string | undefined }) {
  const session = useSession();
  const [mode, setMode] = useState<Mode>('login');
  const [form, setForm] = useState({
    email: '',
    password: '',
    companyName: '',
    propertyName: '',
    ownerName: '',
    phone: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const device = useDevicePeople();
  const [useEmail, setUseEmail] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFields({});
    const schema = mode === 'login' ? loginBody : registerBody;
    const body =
      mode === 'login'
        ? { email: form.email, password: form.password }
        : {
            email: form.email,
            password: form.password,
            companyName: form.companyName,
            propertyName: form.propertyName,
            ownerName: form.ownerName,
            ...(form.phone ? { phone: form.phone } : {}),
          };
    const checked = schema.safeParse(body);
    if (!checked.success) {
      setFields(Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    const res =
      mode === 'login' ? await session.login(form.email, form.password) : await session.register(checked.data);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      setFields(res.fields ?? {});
    }
  }

  return (
    <main className={s.page}>
      <section className={s.side}>
        <div>
          <span className={s.product}>
            <Mark className="" />
            GuestsHouse
          </span>
          <h1>Every room, guest and franc, in one place.</h1>
          <p>Check guests in, keep their bills, take payments and run the kitchen, even when the internet drops.</p>
          <div className={s.tags} aria-hidden>
            <span className={`${s.tag} ${s.tagIn}`}>101</span>
            <span className={s.tag}>102</span>
            <span className={`${s.tag} ${s.tagArriving}`}>201</span>
            <span className={`${s.tag} ${s.tagIn}`}>304</span>
          </div>
        </div>
        <span className={s.maker}>
          A product of <img src="/brand/brightlink.png" alt="BrightLink Technologies" width={108} height={41} />
        </span>
      </section>
      <section className={s.formSide}>
        {mode === 'forgot' ? (
          <ForgotPassword initialEmail={form.email} onBack={() => setMode('login')} />
        ) : device.data && !useEmail && mode === 'login' ? (
          <div className={s.form}>
            {reason ? <Banner tone="warn">{reason}</Banner> : null}
            <QuickSwitch device={device.data} onEmail={() => setUseEmail(true)} />
          </div>
        ) : (
          <form className={s.form} onSubmit={submit} noValidate>
            <h2>{mode === 'login' ? 'Log in' : 'Start your free trial'}</h2>
            {reason && mode === 'login' ? <Banner tone="warn">{reason}</Banner> : null}
            {error ? <Banner tone="error">{error}</Banner> : null}
            {mode === 'register' ? (
              <>
                <TextField
                  label="Your name"
                  autoComplete="name"
                  value={form.ownerName}
                  onChange={set('ownerName')}
                  error={fields.ownerName}
                />
                <TextField
                  label="Business name"
                  hint="As it appears on receipts"
                  value={form.companyName}
                  onChange={set('companyName')}
                  error={fields.companyName}
                />
                <TextField
                  label="Guesthouse name"
                  hint="You can add more guesthouses later"
                  value={form.propertyName}
                  onChange={set('propertyName')}
                  error={fields.propertyName}
                />
                <TextField
                  label="Phone (optional)"
                  type="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={set('phone')}
                  error={fields.phone}
                />
              </>
            ) : null}
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={set('email')}
              error={fields.email}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              hint={mode === 'register' ? 'At least 8 characters' : undefined}
              value={form.password}
              onChange={set('password')}
              error={fields.password}
            />
            <Button type="submit" variant="primary" block busy={busy}>
              {mode === 'login' ? 'Log in' : 'Create my account'}
            </Button>
            {mode === 'login' ? (
              <p className={s.switch}>
                <button type="button" onClick={() => setMode('forgot')}>
                  Forgot password?
                </button>
              </p>
            ) : null}
            {mode === 'login' && device.checked && !device.data ? (
              <details className={s.pinHelp}>
                <summary>Log in with a PIN?</summary>
                <p>
                  {device.registered
                    ? 'This device is set up for PIN login, but nobody has chosen a PIN yet. Log in with your email once, then choose your PIN in My account.'
                    : 'A shared front desk device can show everyone’s name and a PIN pad instead of this form. A manager logs in here once and picks "Set up this device" on the Today screen.'}
                </p>
              </details>
            ) : null}
            <p className={s.switch}>
              {mode === 'login' ? 'New here?' : 'Already have an account?'}
              <button type="button" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
                {mode === 'login' ? 'Start a free trial' : 'Log in'}
              </button>
            </p>
          </form>
        )}
      </section>
    </main>
  );
}
