import {
  EMAIL_REPORTS,
  EMAIL_REPORTS_LABEL,
  NAV_LAYOUTS,
  readPreferences,
  type EmailReports,
  type NavLayout,
} from '../contracts';
import { SignOut } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { Panel } from './Panel';
import { Picture, PictureUpload } from './Picture';
import { useToast } from './Toast';
import { Banner, Button, Row, Rows, Section, Segmented, SelectField, TextField } from './ui';

const LAYOUT_LABEL: Record<NavLayout, string> = {
  auto: 'Automatic',
  bottom: 'Bottom bar',
  side: 'Side menu',
};

/** The person's own corner: their picture, how the menu looks on a phone, their password, log out. */
export function MyAccountPanel({ onClose, onLogout }: { onClose: () => void; onLogout: () => void }) {
  const me = useMe();
  const toast = useToast();
  const user = me.view.user;
  const prefs = readPreferences(user.preferences);
  const [layout, setLayout] = useState<NavLayout>(prefs.navLayout);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [reports, setReports] = useState<EmailReports>(prefs.emailReports);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(user.hasPhoto ? 'saved' : null);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function chooseLayout(v: NavLayout) {
    const before = layout;
    setLayout(v);
    setLayoutError(null);
    const r = await api.patch('/api/me/preferences', { navLayout: v });
    if (!r.ok) {
      setLayout(before);
      return setLayoutError(r.error);
    }
    await me.reload();
    toast('Menu layout saved');
  }

  async function chooseReports(v: EmailReports) {
    setReportsError(null);
    const r = await api.patch('/api/me/preferences', { emailReports: v });
    if (!r.ok) return setReportsError(r.error);
    setReports(v);
    await me.reload();
    toast('Email report choice saved');
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (pw.next.length < 8) return setPwError('Your new password needs at least 8 characters.');
    if (pw.next !== pw.again) return setPwError('The two new passwords are not the same.');
    setBusy(true);
    const r = await api.post('/api/me/password', { currentPassword: pw.current, newPassword: pw.next });
    setBusy(false);
    if (!r.ok) return setPwError(r.fields?.currentPassword ?? r.error);
    setPw({ current: '', next: '', again: '' });
    toast('Password changed');
  }

  return (
    <Panel
      title="My account"
      subtitle={user.email}
      onClose={onClose}
      footer={
        <Button variant="danger" icon={<SignOut size={18} />} onClick={onLogout}>
          Log out
        </Button>
      }
    >
      <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
        <Picture
          kind="person"
          id={user.id}
          token={photo}
          alt={user.name}
          style={{ width: 72, height: 72, borderRadius: '50%', flex: 'none' }}
        />
        <div style={{ minWidth: 0 }}>
          <strong style={{ fontSize: 'var(--text-lg)', display: 'block' }}>{user.name}</strong>
          <span style={{ color: 'var(--text-muted)' }}>{me.view.company?.name ?? 'GuestsHouse platform'}</span>
        </div>
      </div>
      {me.offline ? (
        <Banner tone="warn">No connection: these settings can be changed when the connection returns.</Banner>
      ) : (
        <PictureUpload
          kind="person"
          id={user.id}
          token={photo}
          label="your picture"
          capture="user"
          onChanged={(t) => {
            setPhoto(t);
            void me.reload();
          }}
        />
      )}

      <Section title="Menu on a phone">
        <Segmented<NavLayout>
          label="Menu layout"
          value={layout}
          onChange={(v) => void chooseLayout(v)}
          options={NAV_LAYOUTS.map((v) => ({ value: v, label: LAYOUT_LABEL[v] }))}
        />
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          {layout === 'bottom'
            ? 'The main screens sit in a bar at the bottom, under your thumb.'
            : layout === 'side'
              ? 'A menu button at the top opens every screen in a side menu.'
              : 'A bottom bar while you have five screens or fewer, a side menu when you have more.'}{' '}
          On a computer the menu is always on the left.
        </p>
        {layoutError ? <Banner tone="error">{layoutError}</Banner> : null}
      </Section>

      {me.view.company ? (
        <Section title="The report by email">
          <SelectField
            label="Send me the money and rooms report"
            hint="Yesterday's rooms sold, income, money received by cash, MoMo or card, and expenses; this morning's arrivals, departures and what guests owe; and what needs you (cash differences, urgent repairs, rooms out of order, low stock). Sent around 07:00."
            value={reports}
            disabled={me.offline}
            onChange={(e) => void chooseReports(e.target.value as EmailReports)}
            options={EMAIL_REPORTS.map((v) => ({ value: v, label: EMAIL_REPORTS_LABEL[v] }))}
          />
          {reportsError ? <Banner tone="error">{reportsError}</Banner> : null}
          {me.canSomewhere('money:reports') ? (
            <Button
              busy={sampleBusy}
              disabled={me.offline}
              onClick={async () => {
                setSampleBusy(true);
                const r = await api.post<{ to: string }>('/api/reports/owner-report/sample');
                setSampleBusy(false);
                // "Sent" only when the email really went out.
                toast(r.ok ? `Report sent to ${r.data.to}` : r.error, r.ok ? undefined : 'error');
              }}
            >
              Send me this morning&rsquo;s report now
            </Button>
          ) : null}
        </Section>
      ) : null}

      <Section title="Where you work">
        <Rows>
          {me.view.properties.map((p) => (
            <Row key={p.id} title={p.name} sub={p.id === me.propertyId ? 'Open now' : undefined} />
          ))}
        </Rows>
      </Section>

      <QuickSwitchSection />

      <Section title="Change password">
        <form style={{ display: 'grid', gap: 'var(--space-3)' }} onSubmit={changePassword} noValidate>
          {pwError ? <Banner tone="error">{pwError}</Banner> : null}
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={pw.current}
            onChange={(e) => setPw({ ...pw, current: e.target.value })}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 8 characters"
            value={pw.next}
            onChange={(e) => setPw({ ...pw, next: e.target.value })}
          />
          <TextField
            label="New password again"
            type="password"
            autoComplete="new-password"
            value={pw.again}
            onChange={(e) => setPw({ ...pw, again: e.target.value })}
          />
          <Button type="submit" busy={busy} disabled={me.offline}>
            Change password
          </Button>
        </form>
      </Section>
    </Panel>
  );
}

/** A PIN for switching person on a shared device, and (for managers) setting this device up. */
function QuickSwitchSection() {
  const me = useMe();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deviceName, setDeviceName] = useState('Front desk');
  const [deviceMsg, setDeviceMsg] = useState<string | null>(null);
  const has = me.view.user.hasPin;
  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    const r = await api.put('/api/me/pin', { currentPassword: password, pin: value });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    setPassword('');
    setPin('');
    await me.reload();
    toast(value ? 'PIN saved' : 'PIN removed');
  };
  return (
    <Section title="Quick switch PIN">
      <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        On a shared device set up by your manager, pick your name and type this PIN instead of your password.{' '}
        {has ? 'Your PIN is set.' : 'You have no PIN yet.'}
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="New PIN (4 to 6 digits)"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
      />
      <TextField
        label="Your password, to confirm"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <Button busy={busy} disabled={me.offline || pin.length < 4 || !password} onClick={() => void save(pin)}>
          {has ? 'Change PIN' : 'Set PIN'}
        </Button>
        {has ? (
          <Button variant="ghost" disabled={me.offline || !password} onClick={() => void save(null)}>
            Remove PIN
          </Button>
        ) : null}
      </div>
      {me.can('admin:settings') ? (
        <div
          style={{
            display: 'grid',
            gap: 'var(--space-3)',
            borderTop: '1px solid var(--line)',
            paddingTop: 'var(--space-4)',
          }}
        >
          <strong>This device</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
            Set up the device you are using now (a front desk tablet) so staff can switch with their PIN. Do it only on
            a device that stays at the guesthouse. You can stop it later in Settings.
          </p>
          {deviceMsg ? <Banner tone="info">{deviceMsg}</Banner> : null}
          <TextField label="Name of this device" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
          <Button
            disabled={me.offline || deviceName.trim().length < 2}
            onClick={async () => {
              const r = await api.post('/api/devices', { name: deviceName.trim() });
              setDeviceMsg(
                r.ok
                  ? `This device is set up as "${deviceName.trim()}". After you log out, staff with a PIN can pick their name.`
                  : r.error,
              );
            }}
          >
            Set up this device
          </Button>
        </div>
      ) : null}
    </Section>
  );
}
