import {
  MODULE_LABEL,
  newId,
  OPTIONAL_MODULES,
  type AnnouncementTone,
  type AnnouncementView,
  type Module,
  type PlanView,
  type PlatformActivityView,
  type PlatformInvoiceView,
  type PlatformSettingsView,
} from '../../contracts';
import { Plus } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Panel } from '../../components/Panel';
import t from '../../components/Table.module.css';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  MoneyField,
  Segmented,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { ago, dateTimeLabel, money } from '../../lib/format';
import { useResource, type Resource } from '../../lib/useResource';
import { InvoiceTable, PaymentDialog, VoidDialog } from './CompanyPanel';
import s from './Platform.module.css';

/** Every invoice, open ones first to chase. */
export function InvoicesTab() {
  const toast = useToast();
  const res = useResource<PlatformInvoiceView[]>('/api/platform/invoices');
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [pay, setPay] = useState<PlatformInvoiceView | null>(null);
  const [cancel, setCancel] = useState<PlatformInvoiceView | null>(null);
  if (res.error) return <Banner tone="error">{res.error}</Banner>;
  if (!res.data) return <Spinner />;
  const list = show === 'open' ? res.data.filter((i) => i.status === 'open') : res.data;
  const overdue = res.data.filter((i) => i.status === 'open' && i.dueOn < new Date().toISOString().slice(0, 10));
  return (
    <>
      <div className={s.head}>
        <Segmented<'open' | 'all'>
          label="Invoices"
          value={show}
          onChange={setShow}
          options={[
            { value: 'open', label: 'To be paid' },
            { value: 'all', label: 'All' },
          ]}
        />
        {overdue.length ? (
          <span className={t.bad}>
            {overdue.length} past due,{' '}
            {money(
              overdue.reduce((n, i) => n + i.amount - i.paid, 0),
              overdue[0]!.currency,
            )}
          </span>
        ) : null}
      </div>
      {list.length ? (
        <InvoiceTable invoices={list} currency="RWF" withCompany onPay={setPay} onVoid={setCancel} />
      ) : (
        <Empty title={show === 'open' ? 'Nothing to be paid' : 'No invoices yet'}>
          Invoices are issued from a company, or by themselves a week before a paid period ends.
        </Empty>
      )}
      {pay ? (
        <PaymentDialog
          invoice={pay}
          onClose={() => setPay(null)}
          onDone={() => {
            setPay(null);
            toast('Payment recorded');
            res.reload();
          }}
        />
      ) : null}
      {cancel ? (
        <VoidDialog
          invoice={cancel}
          onClose={() => setCancel(null)}
          onDone={() => {
            setCancel(null);
            toast('Invoice cancelled');
            res.reload();
          }}
        />
      ) : null}
    </>
  );
}

export function PlansTab({ plans }: { plans: Resource<PlanView[]> }) {
  const [open, setOpen] = useState<PlanView | 'new' | null>(null);
  if (plans.error) return <Banner tone="error">{plans.error}</Banner>;
  if (!plans.data) return <Spinner />;
  return (
    <>
      <div className={s.head}>
        <p className={s.sub}>A price change applies from each company's next invoice.</p>
        <Button icon={<Plus size={18} />} onClick={() => setOpen('new')}>
          New plan
        </Button>
      </div>
      <div className={t.scroll}>
        <table className={t.table}>
          <thead>
            <tr>
              <th>Plan</th>
              <th data-align="right">A month</th>
              <th data-align="right">A year</th>
              <th data-align="right">Setup</th>
              <th data-align="right">Rooms</th>
              <th data-align="right">Properties</th>
              <th>Modules</th>
              <th data-align="right">Companies</th>
            </tr>
          </thead>
          <tbody>
            {plans.data.map((p) => (
              <tr key={p.id} data-click onClick={() => setOpen(p)}>
                <td>
                  <span className={t.strong}>{p.name}</span> {p.active ? null : <Badge tone="neutral">Not sold</Badge>}
                  <div className={t.muted}>{p.description}</div>
                </td>
                <td data-align="right">{money(p.monthlyPrice, p.currency)}</td>
                <td data-align="right">{money(p.yearlyPrice, p.currency)}</td>
                <td data-align="right">{money(p.setupFee, p.currency)}</td>
                <td data-align="right">{p.maxRooms ?? 'No limit'}</td>
                <td data-align="right">{p.maxProperties ?? 'No limit'}</td>
                <td>
                  {OPTIONAL_MODULES.filter((m) => p.modules.includes(m))
                    .map((m) => MODULE_LABEL[m])
                    .join(', ')}
                </td>
                <td data-align="right">{p.companies}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? (
        <PlanPanel
          plan={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onSaved={(l) => {
            plans.setData(l);
            setOpen(null);
          }}
        />
      ) : null}
    </>
  );
}

function PlanPanel({
  plan,
  onClose,
  onSaved,
}: {
  plan: PlanView | null;
  onClose: () => void;
  onSaved: (l: PlanView[]) => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    key: plan?.key ?? '',
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    monthlyPrice: (plan?.monthlyPrice ?? '') as number | '',
    yearlyPrice: (plan?.yearlyPrice ?? '') as number | '',
    setupFee: (plan?.setupFee ?? 0) as number | '',
    currency: plan?.currency ?? 'RWF',
    modules: plan?.modules ?? (['frontdesk', 'money', 'admin'] as Module[]),
    maxRooms: plan?.maxRooms == null ? '' : String(plan.maxRooms),
    maxProperties: plan?.maxProperties == null ? '' : String(plan.maxProperties),
    active: plan?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const limit = (v: string) => (v.trim() ? Number(v) : null);
  async function save() {
    setBusy(true);
    const body = {
      name: f.name.trim(),
      description: f.description.trim(),
      monthlyPrice: f.monthlyPrice || 0,
      yearlyPrice: f.yearlyPrice || 0,
      setupFee: f.setupFee || 0,
      currency: f.currency,
      modules: [...new Set<Module>(['frontdesk', 'money', 'admin', ...f.modules])],
      maxRooms: limit(f.maxRooms),
      maxProperties: limit(f.maxProperties),
      active: f.active,
    };
    const r = plan
      ? await api.patch<PlanView[]>(`/api/platform/plans/${plan.id}`, body)
      : await api.post<PlanView[]>('/api/platform/plans', { key: f.key.trim(), ...body });
    setBusy(false);
    if (!r.ok) {
      setFields(r.fields ?? {});
      return setError(r.error);
    }
    toast('Plan saved');
    onSaved(r.data);
  }
  return (
    <Panel
      title={plan ? plan.name : 'New plan'}
      onClose={onClose}
      footer={
        <Button variant="primary" busy={busy} disabled={f.name.trim().length < 2} onClick={() => void save()}>
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {plan ? null : (
        <TextField
          label="Key"
          hint="A short name for the system, never changed: small letters, like business_plus."
          value={f.key}
          error={fields.key}
          onChange={(e) => setF({ ...f, key: e.target.value })}
        />
      )}
      <TextField
        label="Name"
        value={f.name}
        error={fields.name}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <TextField
        label="What it is for"
        value={f.description}
        onChange={(e) => setF({ ...f, description: e.target.value })}
      />
      <MoneyField
        label="Price a month"
        currency={f.currency}
        value={f.monthlyPrice}
        onChange={(v) => setF({ ...f, monthlyPrice: v })}
      />
      <MoneyField
        label="Price a year"
        currency={f.currency}
        value={f.yearlyPrice}
        onChange={(v) => setF({ ...f, yearlyPrice: v })}
      />
      <MoneyField
        label="Setup fee"
        currency={f.currency}
        value={f.setupFee}
        onChange={(v) => setF({ ...f, setupFee: v })}
      />
      <TextField
        label="Most rooms"
        inputMode="numeric"
        hint="Empty: no limit."
        value={f.maxRooms}
        onChange={(e) => setF({ ...f, maxRooms: e.target.value.replace(/\D/g, '') })}
      />
      <TextField
        label="Most properties"
        inputMode="numeric"
        hint="Empty: no limit."
        value={f.maxProperties}
        onChange={(e) => setF({ ...f, maxProperties: e.target.value.replace(/\D/g, '') })}
      />
      <div>
        <strong>Modules (front desk, money and settings are always in)</strong>
        <div className={s.modules}>
          {OPTIONAL_MODULES.map((m) => (
            <Check
              key={m}
              label={MODULE_LABEL[m]}
              checked={f.modules.includes(m)}
              onChange={(on) => setF({ ...f, modules: on ? [...f.modules, m] : f.modules.filter((x) => x !== m) })}
            />
          ))}
        </div>
      </div>
      <Check
        label="Sold to new companies"
        checked={f.active}
        onChange={(active) => setF({ ...f, active })}
        hint="Untick to stop offering it; companies on it keep it."
      />
      {plan?.companies ? (
        <p className={s.sub}>
          {plan.companies} compan{plan.companies === 1 ? 'y is' : 'ies are'} on this plan. Changing its modules changes
          theirs at once.
        </p>
      ) : null}
    </Panel>
  );
}

export function AnnouncementsTab() {
  const toast = useToast();
  const res = useResource<AnnouncementView[]>('/api/platform/announcements');
  const [id, setId] = useState(newId);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tone, setTone] = useState<AnnouncementTone>('info');
  const [ends, setEnds] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = new Date().toISOString();
  return (
    <>
      <section className={s.lines} aria-label="New announcement">
        <div className={s.head}>
          <h2>Tell every company</h2>
        </div>
        {error ? <Banner tone="error">{error}</Banner> : null}
        <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <TextArea label="More (optional)" value={body} onChange={(e) => setBody(e.target.value)} />
        <Segmented<AnnouncementTone>
          label="Kind"
          value={tone}
          onChange={setTone}
          options={[
            { value: 'info', label: 'News' },
            { value: 'warning', label: 'Warning' },
          ]}
        />
        <TextField label="Show until (optional)" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} />
        <div>
          <Button
            variant="primary"
            busy={busy}
            disabled={title.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const r = await api.post<AnnouncementView[]>('/api/platform/announcements', {
                id,
                title: title.trim(),
                body: body.trim(),
                tone,
                ...(ends ? { endsOn: ends } : {}),
              });
              setBusy(false);
              if (!r.ok) return setError(r.error);
              res.setData(r.data);
              setId(newId());
              setTitle('');
              setBody('');
              setEnds('');
              setError(null);
              toast('Announcement shown to every company');
            }}
          >
            Show to every company
          </Button>
        </div>
      </section>
      {res.data?.length ? (
        <div className={t.scroll}>
          <table className={t.table}>
            <thead>
              <tr>
                <th>Announcement</th>
                <th>Kind</th>
                <th data-align="right">From</th>
                <th data-align="right">Until</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {res.data.map((a) => {
                const live = !a.endsAt || a.endsAt > now;
                return (
                  <tr key={a.id}>
                    <td>
                      <span className={t.strong}>{a.title}</span>
                      {a.body ? <div className={t.muted}>{a.body}</div> : null}
                    </td>
                    <td>
                      <Badge tone={a.tone === 'warning' ? 'ochre' : 'brand'}>
                        {a.tone === 'warning' ? 'Warning' : 'News'}
                      </Badge>
                    </td>
                    <td data-align="right">{dateTimeLabel(a.startsAt)}</td>
                    <td data-align="right">{a.endsAt ? dateTimeLabel(a.endsAt) : 'Until ended'}</td>
                    <td data-align="right">
                      {live ? (
                        <Button
                          size="small"
                          onClick={async () => {
                            const r = await api.post<AnnouncementView[]>(`/api/platform/announcements/${a.id}/end`);
                            if (!r.ok) return setError(r.error);
                            res.setData(r.data);
                            toast('Announcement ended');
                          }}
                        >
                          End now
                        </Button>
                      ) : (
                        <span className={t.muted}>Ended</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

export function ActivityTab() {
  const res = useResource<PlatformActivityView[]>('/api/platform/activity');
  if (res.error) return <Banner tone="error">{res.error}</Banner>;
  if (!res.data) return <Spinner />;
  if (!res.data.length) return <Empty title="Nothing yet">What the platform's admins do shows here.</Empty>;
  return (
    <div className={t.scroll}>
      <table className={t.table}>
        <thead>
          <tr>
            <th>When</th>
            <th>Who</th>
            <th>Company</th>
            <th>What</th>
          </tr>
        </thead>
        <tbody>
          {res.data.map((a) => (
            <tr key={a.id}>
              <td title={dateTimeLabel(a.at)}>{ago(a.at)}</td>
              <td>{a.byName}</td>
              <td>{a.companyName ?? '—'}</td>
              <td>{a.summary}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SettingsTab() {
  const toast = useToast();
  const res = useResource<PlatformSettingsView>('/api/platform/settings');
  const [f, setF] = useState<PlatformSettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (res.data) setF(res.data);
  }, [res.data]);
  if (res.error) return <Banner tone="error">{res.error}</Banner>;
  if (!f) return <Spinner />;
  return (
    <section className={s.lines} style={{ maxWidth: 640 }}>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextArea
        label="How to pay"
        hint="On every invoice and in each owner's Plan and billing: bank account, mobile money number, who to call."
        rows={5}
        value={f.howToPay}
        onChange={(e) => setF({ ...f, howToPay: e.target.value })}
      />
      <TextField
        label="Invoice footer"
        value={f.invoiceFooter}
        onChange={(e) => setF({ ...f, invoiceFooter: e.target.value })}
      />
      <TextField
        label="Support email"
        type="email"
        value={f.supportEmail}
        onChange={(e) => setF({ ...f, supportEmail: e.target.value })}
      />
      <div>
        <Button
          variant="primary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const r = await api.patch<PlatformSettingsView>('/api/platform/settings', {
              howToPay: f.howToPay,
              invoiceFooter: f.invoiceFooter,
              ...(f.supportEmail.trim() ? { supportEmail: f.supportEmail.trim() } : {}),
            });
            setBusy(false);
            if (!r.ok) return setError(r.error);
            res.setData(r.data);
            setError(null);
            toast('Platform settings saved');
          }}
        >
          Save
        </Button>
      </div>
      <p className={s.sub}>
        Online payment (Flutterwave or Paystack) is not connected yet: payments are recorded by hand from each invoice.
      </p>
    </section>
  );
}
