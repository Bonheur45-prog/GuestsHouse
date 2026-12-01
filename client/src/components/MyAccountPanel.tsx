import { NAV_LAYOUTS, readPreferences, type NavLayout } from '@gh/contracts';
import { SignOut } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { Panel } from './Panel';
import { Picture, PictureUpload } from './Picture';
import { useToast } from './Toast';
import { Banner, Button, Row, Rows, Section, Segmented, TextField } from './ui';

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

      <Section title="Where you work">
        <Rows>
          {me.view.properties.map((p) => (
            <Row key={p.id} title={p.name} sub={p.id === me.propertyId ? 'Open now' : undefined} />
          ))}
        </Rows>
      </Section>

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
