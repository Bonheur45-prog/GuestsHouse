import type { MomoAccountView, MomoEnvironment } from '../../contracts';
import { useState } from 'react';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Grid2, Section, Segmented, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { dateTimeLabel } from '../../lib/format';
import { useResource } from '../../lib/useResource';

/**
 * The company's own MTN MoMo Collections account. The keys come from MTN (the sandbox from
 * momodeveloper.mtn.co.rw, live keys after MTN Rwanda approves the business). They are sent once
 * and kept encrypted on the server; this screen never shows them again.
 */
export function MomoSection() {
  const toast = useToast();
  const res = useResource<MomoAccountView>('/api/momo/account');
  const a = res.data;
  const [env, setEnv] = useState<MomoEnvironment | null>(null);
  const [apiUser, setApiUser] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [subscriptionKey, setSubscriptionKey] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  const [checked, setChecked] = useState<{ ok: boolean; message: string } | null>(null);
  const environment = env ?? a?.environment ?? 'sandbox';

  if (!a) return res.error ? <Banner tone="error">{res.error}</Banner> : null;
  return (
    <Section
      title="MTN MoMo payments"
      id="set-momo"
      action={
        a.connected ? (
          <Badge tone={a.environment === 'production' ? 'leaf' : 'ochre'}>
            {a.environment === 'production' ? 'Live' : 'Sandbox: test money'}
          </Badge>
        ) : undefined
      }
    >
      <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        Connect your own MoMo merchant account, and reception can ask a guest&rsquo;s phone to pay: the guest approves
        with their PIN and the payment lands on the bill by itself. Try it first with MTN&rsquo;s free sandbox (keys
        from momodeveloper.mtn.co.rw). Live payments need MTN Rwanda to approve your business first.
      </p>
      {!a.available ? (
        <Banner tone="warn">
          MoMo can not be connected on this server yet. Ask GuestsHouse support to switch it on.
        </Banner>
      ) : (
        <form
          style={{ display: 'grid', gap: 'var(--space-3)' }}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy('save');
            setError(null);
            setChecked(null);
            const r = await api.put<MomoAccountView>('/api/momo/account', {
              environment,
              apiUser: (apiUser ?? a.apiUser ?? '').trim(),
              ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
              ...(subscriptionKey.trim() ? { subscriptionKey: subscriptionKey.trim() } : {}),
              ...(environment === 'production' && (target ?? a.targetEnvironment)
                ? { targetEnvironment: (target ?? a.targetEnvironment)!.trim() }
                : {}),
            });
            setBusy(null);
            if (!r.ok) {
              setError(r.error);
              setErrors(r.fields ?? {});
              return;
            }
            res.setData(r.data);
            setApiKey('');
            setSubscriptionKey('');
            setErrors({});
            toast(a.connected ? 'MoMo settings saved' : 'MoMo connected');
          }}
        >
          <Segmented<MomoEnvironment>
            label="Account"
            value={environment}
            onChange={setEnv}
            options={[
              { value: 'sandbox', label: 'Sandbox (test)' },
              { value: 'production', label: 'Live' },
            ]}
          />
          <TextField
            label="API user"
            hint="From MTN: letters and digits like 0a5c7e5e-2b9a-4c1e-9d55-0a0b0c0d0e0f"
            value={apiUser ?? a.apiUser ?? ''}
            onChange={(e) => setApiUser(e.target.value)}
            error={errors.apiUser}
            autoComplete="off"
          />
          <Grid2>
            <TextField
              label="API key"
              type="password"
              autoComplete="new-password"
              placeholder={a.connected ? 'Saved. Type to replace it' : ''}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              error={errors.apiKey}
            />
            <TextField
              label="Subscription key (Collections)"
              type="password"
              autoComplete="new-password"
              placeholder={a.connected ? 'Saved. Type to replace it' : ''}
              value={subscriptionKey}
              onChange={(e) => setSubscriptionKey(e.target.value)}
              error={errors.subscriptionKey}
            />
          </Grid2>
          {environment === 'production' ? (
            <TextField
              label="MTN target environment"
              hint="MTN tells you this with the live keys; in Rwanda it is usually mtnrwanda"
              value={target ?? a.targetEnvironment ?? 'mtnrwanda'}
              onChange={(e) => setTarget(e.target.value)}
              error={errors.targetEnvironment}
            />
          ) : null}
          {error ? <Banner tone="error">{error}</Banner> : null}
          {checked ? <Banner tone={checked.ok ? 'ok' : 'error'}>{checked.message}</Banner> : null}
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Button type="submit" variant="primary" busy={busy === 'save'}>
              {a.connected ? 'Save MoMo settings' : 'Connect MoMo'}
            </Button>
            {a.connected ? (
              <Button
                busy={busy === 'check'}
                onClick={async () => {
                  setBusy('check');
                  const r = await api.post<{ ok: boolean; message: string }>('/api/momo/account/check');
                  setBusy(null);
                  setChecked(r.ok ? r.data : { ok: false, message: r.error });
                }}
              >
                Test the connection
              </Button>
            ) : null}
          </div>
          {a.updatedAt ? (
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-faint)' }}>
              Last changed {dateTimeLabel(a.updatedAt)}. The keys are kept encrypted and never shown again.
            </p>
          ) : null}
        </form>
      )}
    </Section>
  );
}
