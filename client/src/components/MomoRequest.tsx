import { newId, type MomoRequestView } from '../contracts';
import { DeviceMobile } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { useMe } from '../lib/session';
import { Badge, Banner, Button, TextField } from './ui';

const EVERY_MS = 3000;
const TRIES = 40; // about two minutes: MTN asks the guest to approve within that time

/**
 * "Ask the guest's phone to pay": MTN MoMo sends the guest a prompt; they approve with their
 * PIN. This screen asks the server how it went every few seconds. The payment appears on the
 * bill only when MTN says it succeeded; never before.
 */
export function MomoRequest({
  stayId,
  amount,
  phone: guestPhone,
  sandbox,
  onPaid,
}: {
  stayId: string;
  amount: number;
  phone: string | null;
  sandbox: boolean;
  onPaid: () => void;
}) {
  const me = useMe();
  const [phone, setPhone] = useState(guestPhone ?? '');
  const [request, setRequest] = useState<MomoRequestView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitedOut, setWaitedOut] = useState(false);
  const tries = useRef(0);
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  });

  // While MTN has not answered, ask again every few seconds, for about two minutes.
  const pendingId = request?.status === 'pending' && !waitedOut ? request.id : null;
  useEffect(() => {
    if (!pendingId) return;
    let live = true;
    const timer = setTimeout(async () => {
      tries.current += 1;
      const r = await api.get<MomoRequestView>(`/api/momo/requests/${pendingId}`);
      if (!live) return;
      if (r.ok) {
        setRequest(r.data);
        if (r.data.status === 'successful') paid.current();
      }
      if (tries.current >= TRIES) setWaitedOut(true);
    }, EVERY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pendingId, request]);

  const send = async () => {
    setBusy(true);
    setError(null);
    setWaitedOut(false);
    tries.current = 0;
    const r = await api.post<MomoRequestView>('/api/momo/requests', { id: newId(), stayId, amount, phone });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setRequest(r.data);
  };

  if (request?.status === 'pending')
    return (
      <div role="status" style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <Banner tone="info">
          Waiting for the guest to approve {money(request.amount, request.currency)} on {request.phone}. They get a
          prompt from MTN and type their MoMo PIN.
        </Banner>
        {waitedOut ? (
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Button
              onClick={() => {
                tries.current = 0;
                setWaitedOut(false);
              }}
            >
              Check again
            </Button>
            <Button variant="ghost" onClick={() => setRequest(null)}>
              Start again
            </Button>
          </div>
        ) : null}
      </div>
    );

  return (
    <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
      {sandbox ? (
        <span style={{ justifySelf: 'start' }}>
          <Badge tone="ochre">MTN sandbox: test money only</Badge>
        </span>
      ) : null}
      {request?.status === 'successful' ? (
        <Banner tone="ok">
          {money(request.amount, request.currency)} received by MTN MoMo from {request.phone}. It is on the bill.
        </Banner>
      ) : null}
      {request?.status === 'failed' ? <Banner tone="error">{request.reason ?? 'MTN MoMo refused it.'}</Banner> : null}
      <TextField
        label="Guest's MoMo number"
        type="tel"
        inputMode="tel"
        placeholder="078 123 4567"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
      />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Button
        variant="primary"
        icon={<DeviceMobile size={20} />}
        busy={busy}
        disabled={me.offline || amount <= 0 || phone.replace(/[^0-9]/g, '').length < 9}
        onClick={() => void send()}
      >
        Ask their phone to pay {amount > 0 ? money(amount, me.currency) : ''}
      </Button>
      {me.offline ? <p style={{ fontSize: 'var(--text-sm)' }}>Needs a connection.</p> : null}
    </div>
  );
}
