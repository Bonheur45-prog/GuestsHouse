import { Backspace } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Banner, Button } from '../../components/ui';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useSession } from '../../lib/session';
import s from './QuickSwitch.module.css';

interface DevicePeople {
  deviceName: string;
  companyName: string;
  people: { id: string; name: string; hasPhoto: boolean }[];
}

/** Asks the server whether this browser is a shared device, and who may switch in on it. */
export function useDevicePeople() {
  const [data, setData] = useState<DevicePeople | null>(null);
  const [checked, setChecked] = useState(false);
  // Set up for PIN login, whether or not anyone has a PIN yet.
  const [registered, setRegistered] = useState(false);
  useEffect(() => {
    let live = true;
    void api.get<DevicePeople>('/api/auth/device').then((r) => {
      if (!live) return;
      setRegistered(r.ok);
      if (r.ok && r.data.people.length) setData(r.data);
      setChecked(true);
    });
    return () => {
      live = false;
    };
  }, []);
  return { data, checked, registered };
}

/** "Who is working?" then a PIN pad. Used on a shared front desk device. */
export function QuickSwitch({ device, onEmail }: { device: DevicePeople; onEmail: () => void }) {
  const session = useSession();
  const [who, setWho] = useState<DevicePeople['people'][number] | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function go(value: string) {
    if (!who) return;
    setBusy(true);
    setError(null);
    const r = await session.pinLogin(who.id, value);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      setPin('');
    }
  }
  const press = (d: string) => {
    if (busy) return;
    setError(null);
    setPin((p) => (p.length < 6 ? p + d : p));
  };

  if (!who)
    return (
      <div className={s.wrap}>
        <h2>Who is working?</h2>
        <p className={s.muted}>
          {device.companyName}, {device.deviceName}
        </p>
        <div className={s.people}>
          {device.people.map((p) => (
            <button key={p.id} type="button" className={s.person} onClick={() => setWho(p)}>
              <span className={s.face}>{initials(p.name)}</span>
              <span>{p.name}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" onClick={onEmail}>
          Log in with email and password
        </Button>
      </div>
    );

  return (
    <form
      className={s.wrap}
      onSubmit={(e) => {
        e.preventDefault();
        if (pin.length >= 4) void go(pin);
      }}
    >
      <h2>Hello, {who.name.split(' ')[0]}</h2>
      <p className={s.muted}>Type your PIN</p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className={s.dots} aria-live="polite" aria-label={`${pin.length} digits typed`}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={i < pin.length ? s.dotOn : s.dot} />
        ))}
      </div>
      <input
        className={s.hidden}
        aria-label="PIN"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      <div className={s.pad}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className={s.key} onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button
          type="button"
          className={s.key}
          onClick={() => setPin((p) => p.slice(0, -1))}
          aria-label="Remove a digit"
        >
          <Backspace size={24} />
        </button>
        <button type="button" className={s.key} onClick={() => press('0')}>
          0
        </button>
        <button type="submit" className={`${s.key} ${s.ok}`} disabled={pin.length < 4 || busy}>
          {busy ? '…' : 'OK'}
        </button>
      </div>
      <Button
        variant="ghost"
        onClick={() => {
          setWho(null);
          setPin('');
          setError(null);
        }}
      >
        Not {who.name.split(' ')[0]}?
      </Button>
    </form>
  );
}
