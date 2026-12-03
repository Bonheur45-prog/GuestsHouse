import { DeviceMobile } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { Banner, Button, TextField } from './ui';

const DISMISSED = 'gh:device-setup-dismissed';
const isDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
};

/**
 * Asks a manager, on a device not yet set up, whether it is the shared front desk device, so
 * staff can switch person with a PIN. Shown on Today until it is set up or waved away.
 */
export function DeviceSetupCard() {
  const me = useMe();
  const [needed, setNeeded] = useState(false);
  const [name, setName] = useState('Front desk');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const may = me.can('admin:settings', false) && !me.view.support;

  useEffect(() => {
    if (!may || me.offline || isDismissed()) return;
    let live = true;
    void api.get('/api/auth/device').then((r) => live && setNeeded(!r.ok));
    return () => {
      live = false;
    };
  }, [may, me.offline]);

  if (!may || (!needed && !done)) return null;
  if (done)
    return (
      <Banner tone="ok">
        This device is set up as "{name.trim()}". Each person chooses a 4-digit PIN in My account; after that, the login
        screen here shows their names and a PIN pad.
        {me.view.user.hasPin ? null : ' Start with yours: open My account.'}
      </Banner>
    );

  return (
    <section
      aria-label="Set up this device"
      style={{
        display: 'grid',
        gap: 'var(--space-3)',
        padding: 'var(--space-4)',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'flex-start' }}>
        <DeviceMobile size={28} weight="duotone" aria-hidden style={{ color: 'var(--brand)', flex: 'none' }} />
        <div>
          <strong>Is this the front desk device?</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
            Set it up and staff switch with a 4-digit PIN instead of typing their email and password. Only do this on a
            device that stays at the guesthouse; you can stop it any time in Settings.
          </p>
        </div>
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Name of this device" value={name} onChange={(e) => setName(e.target.value)} />
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <Button
          variant="primary"
          busy={busy}
          disabled={me.offline || name.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await api.post('/api/devices', { name: name.trim() });
            setBusy(false);
            if (!r.ok) return setError(r.error);
            setDone(true);
          }}
        >
          Set up this device
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            try {
              localStorage.setItem(DISMISSED, '1');
            } catch {
              // Asked again next time.
            }
            setNeeded(false);
          }}
        >
          Not this one
        </Button>
      </div>
    </section>
  );
}
