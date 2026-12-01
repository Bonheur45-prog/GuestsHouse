import { CORE_MODULES, MODULE_DESCRIPTION, MODULE_LABEL, MODULES, type Module } from '../../contracts';
import { useState } from 'react';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

interface View {
  planModules: Module[];
  disabledModules: Module[];
  activeModules: Module[];
}

/** Turn whole parts of the app on or off. Off means hidden and refused for everyone. */
export function ModulesTab() {
  const me = useMe();
  const toast = useToast();
  const res = useResource<View>('/api/settings');
  const [busy, setBusy] = useState<Module | null>(null);
  const v = res.data;
  if (!v) return res.error ? <Banner tone="error">{res.error}</Banner> : <Spinner />;
  return (
    <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 720 }}>
      {MODULES.map((m) => {
        const core = CORE_MODULES.includes(m);
        const inPlan = core || v.planModules.includes(m);
        const on = v.activeModules.includes(m);
        return (
          <div
            key={m}
            style={{
              display: 'flex',
              gap: 'var(--space-4)',
              alignItems: 'center',
              padding: 'var(--space-4)',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 'var(--radius-md)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <strong>{MODULE_LABEL[m]}</strong>
                {core ? (
                  <Badge>Always on</Badge>
                ) : on ? (
                  <Badge tone="leaf">On</Badge>
                ) : inPlan ? (
                  <Badge>Off</Badge>
                ) : (
                  <Badge tone="ochre">Not in your plan</Badge>
                )}
              </div>
              <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>{MODULE_DESCRIPTION[m]}</p>
            </div>
            {!core && inPlan ? (
              <Button
                variant={on ? 'secondary' : 'primary'}
                busy={busy === m}
                disabled={me.offline}
                onClick={async () => {
                  setBusy(m);
                  const r = await api.post<View>('/api/settings/modules', { module: m, on: !on });
                  setBusy(null);
                  if (!r.ok) return toast(r.error, 'error');
                  res.setData(r.data);
                  toast(`${MODULE_LABEL[m]} switched ${on ? 'off' : 'on'}`);
                  void me.reload();
                }}
              >
                {on ? 'Switch off' : 'Switch on'}
              </Button>
            ) : null}
          </div>
        );
      })}
      {/* TODO: plan upgrades and billing come with the payment provider (Flutterwave or Paystack). */}
      <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        To add a part that is not in your plan, contact support.
      </p>
    </div>
  );
}
