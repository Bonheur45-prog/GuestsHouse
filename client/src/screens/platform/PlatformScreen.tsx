import { MODULE_LABEL, OPTIONAL_MODULES, type Module, type PlatformCompanyView } from '@gh/contracts';
import { SignOut } from '@phosphor-icons/react';
import { useState } from 'react';
import { Mark } from '../../components/AppShell';
import { Panel } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Check, Row, Rows, SelectField, Spinner, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { ago, dayLabel } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useResource } from '../../lib/useResource';

/** The Platform Super Admin: every company's plan, modules and status. No guest or money data. */
export default function PlatformScreen() {
  const session = useSession();
  const list = useResource<PlatformCompanyView[]>('/api/platform/companies');
  const [open, setOpen] = useState<PlatformCompanyView | null>(null);
  return (
    <div style={{ minHeight: '100vh' }}>
      <header
        style={{
          background: 'var(--ink)',
          color: 'var(--on-ink)',
          padding: 'var(--space-4) var(--space-6)',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
        }}
      >
        <Mark className="" />
        <strong style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-lg)', flex: 1 }}>
          GuestsHouse platform
        </strong>
        <Button
          variant="ghost"
          icon={<SignOut size={18} color="var(--on-ink)" />}
          onClick={() => void session.logout(true)}
        >
          <span style={{ color: 'var(--on-ink)' }}>Log out</span>
        </Button>
      </header>
      <main style={{ padding: 'var(--space-6)', maxWidth: 1000, display: 'grid', gap: 'var(--space-5)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)' }}>Companies</h1>
        {list.error ? <Banner tone="error">{list.error}</Banner> : null}
        {!list.data ? <Spinner /> : null}
        <Rows>
          {list.data?.map((c) => (
            <Row
              key={c.id}
              onClick={() => setOpen(c)}
              title={c.name}
              sub={`${c.ownerEmail ?? 'No owner'}, ${c.properties} propert${c.properties === 1 ? 'y' : 'ies'}, ${c.rooms} rooms, ${c.people} people${c.lastActivityAt ? `, active ${ago(c.lastActivityAt)}` : ''}`}
              end={
                <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}>
                  <Badge tone={c.status === 'active' ? 'leaf' : c.status === 'trial' ? 'brand' : 'danger'}>
                    {c.status === 'trial'
                      ? `Trial${c.trialEndsAt ? ` to ${dayLabel(c.trialEndsAt.slice(0, 10))}` : ''}`
                      : c.status === 'active'
                        ? 'Active'
                        : 'Suspended'}
                  </Badge>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{c.plan}</span>
                </span>
              }
            />
          ))}
        </Rows>
      </main>
      {open ? (
        <CompanyPanel
          company={open}
          onClose={() => setOpen(null)}
          onSaved={(l) => {
            list.setData(l);
            setOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}

function CompanyPanel({
  company,
  onClose,
  onSaved,
}: {
  company: PlatformCompanyView;
  onClose: () => void;
  onSaved: (l: PlatformCompanyView[]) => void;
}) {
  const toast = useToast();
  const [status, setStatus] = useState(company.status);
  const [plan, setPlan] = useState(company.plan);
  const [modules, setModules] = useState<Module[]>(company.planModules);
  const [trial, setTrial] = useState(company.trialEndsAt?.slice(0, 10) ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Panel
      title={company.name}
      subtitle={`Since ${dayLabel(company.createdAt.slice(0, 10), true)}`}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const r = await api.patch<PlatformCompanyView[]>(`/api/platform/companies/${company.id}`, {
              status,
              plan,
              planModules: modules,
              ...(trial ? { trialEndsAt: trial } : {}),
            });
            setBusy(false);
            if (!r.ok) return setError(r.error);
            toast('Company saved');
            onSaved(r.data);
          }}
        >
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <SelectField
        label="Status"
        value={status}
        onChange={(e) => setStatus(e.target.value as typeof status)}
        options={[
          { value: 'trial', label: 'Trial' },
          { value: 'active', label: 'Active (paying)' },
          { value: 'suspended', label: 'Suspended' },
        ]}
      />
      <TextField label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} />
      {status === 'trial' ? (
        <TextField label="Trial ends" type="date" value={trial} onChange={(e) => setTrial(e.target.value)} />
      ) : null}
      <div>
        <strong>Modules in the plan</strong>
        {OPTIONAL_MODULES.map((m) => (
          <Check
            key={m}
            label={MODULE_LABEL[m]}
            checked={modules.includes(m)}
            onChange={(on) => setModules(on ? [...modules, m] : modules.filter((x) => x !== m))}
          />
        ))}
      </div>
      {status === 'suspended' ? (
        <Banner tone="warn">Everyone in this company is logged out and refused until it is active again.</Banner>
      ) : null}
    </Panel>
  );
}
