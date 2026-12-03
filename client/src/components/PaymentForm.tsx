import { effectiveSettings, newId, PAYMENT_METHOD_LABEL, type PaymentMethod } from '../contracts';
import { useState } from 'react';
import { money } from '../lib/format';
import { useMe } from '../lib/session';
import { useResource } from '../lib/useResource';
import { MomoRequest } from './MomoRequest';
import { Banner, Button, MoneyField, Segmented, TextField } from './ui';

/**
 * Taking money: method, amount, reference. Methods come from the company's settings.
 * The amount starts at what is owed; the server checks it again.
 */
export function PaymentForm({
  due,
  onPay,
  submitLabel = 'Take payment',
  allowMore,
  momo,
}: {
  /** A stay's bill: with MTN MoMo connected, the guest's phone can be asked to pay. */
  momo?: { stayId: string; phone: string | null; onPaid: () => void };
  due: number;
  onPay: (p: { id: string; method: PaymentMethod; amount: number; reference?: string }) => Promise<string | null>;
  submitLabel?: string;
  allowMore?: number;
}) {
  const me = useMe();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const methods = settings.paymentMethods;
  const [method, setMethod] = useState<PaymentMethod>(methods[0] ?? 'cash');
  const [amount, setAmount] = useState<number | ''>(due > 0 ? due : '');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const max = allowMore ?? due;
  const momoStatus = useResource<{ connected: boolean; sandbox: boolean }>(momo ? '/api/momo/status' : null, {
    cacheKey: 'momo-status',
  });
  const askPhone = Boolean(momo && momoStatus.data?.connected && method === 'mtn_momo');
  const [typed, setTyped] = useState(false);

  return (
    <form
      style={{ display: 'grid', gap: 'var(--space-4)' }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (amount === '' || amount <= 0) return setError('Enter the amount received.');
        if (amount > max) return setError(`That is more than is owed (${money(max, me.currency)}).`);
        setBusy(true);
        setError(null);
        const problem = await onPay({
          id: newId(),
          method,
          amount,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        });
        setBusy(false);
        if (problem) setError(problem);
        else {
          setAmount('');
          setReference('');
        }
      }}
    >
      <Segmented
        label="Payment method"
        value={method}
        onChange={setMethod}
        options={methods.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))}
      />
      {askPhone && !typed && momo ? (
        <>
          <MoneyField label="Amount to ask for" currency={me.currency} value={amount} onChange={setAmount} />
          <MomoRequest
            stayId={momo.stayId}
            amount={amount === '' ? 0 : Math.min(amount, max)}
            phone={momo.phone}
            sandbox={Boolean(momoStatus.data?.sandbox)}
            onPaid={momo.onPaid}
          />
          <Button variant="ghost" onClick={() => setTyped(true)}>
            The guest already paid: type the reference
          </Button>
        </>
      ) : (
        <>
          <MoneyField
            label="Amount received"
            currency={me.currency}
            value={amount}
            onChange={setAmount}
            hint={due > 0 ? `Owed now: ${money(due, me.currency)}` : undefined}
          />
          {method !== 'cash' ? (
            <TextField
              label="Reference (optional)"
              hint="The transaction ID on the message, or the card slip number"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          ) : null}
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button type="submit" variant="primary" busy={busy}>
            {submitLabel}
          </Button>
        </>
      )}
    </form>
  );
}
