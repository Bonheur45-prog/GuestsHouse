import {
  BILLING_STATE_LABEL,
  INVOICE_KIND_LABEL,
  INVOICE_KINDS,
  INVOICE_STATUS_LABEL,
  MODULE_LABEL,
  newId,
  OPTIONAL_MODULES,
  PLATFORM_PAYMENT_METHOD_LABEL,
  PLATFORM_PAYMENT_METHODS,
  zonedNow,
  type BillingCycle,
  type InvoiceKind,
  type Module,
  type PlanView,
  type PlatformCompanyView,
  type PlatformInvoiceView,
  type PlatformPaymentMethod,
  type SessionView,
} from '../../contracts';
import { Eye } from '@phosphor-icons/react';
import { useState } from 'react';
import { Dialog, Panel } from '../../components/Panel';
import t from '../../components/Table.module.css';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  MoneyField,
  Section,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { ago, dateTimeLabel, dayLabel, money } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { STATE_TONE } from '../settings/BillingTab';
import s from './Platform.module.css';

const today = () => zonedNow('Africa/Kigali').day;

/** One company, as GuestsHouse sees it: usage, subscription, invoices and support access. */
export function CompanyPanel({
  company: c,
  plans,
  onClose,
  onCompanies,
}: {
  company: PlatformCompanyView;
  plans: PlanView[];
  onClose: () => void;
  onCompanies: (l: PlatformCompanyView[]) => void;
}) {
  const session = useSession();
  const toast = useToast();
  const invoices = useResource<PlatformInvoiceView[]>(`/api/platform/invoices?companyId=${c.id}`);
  const plan = plans.find((p) => p.id === c.planId);
  const [planId, setPlanId] = useState(c.planId ?? '');
  const [cycle, setCycle] = useState<BillingCycle>(c.cycle);
  const [trial, setTrial] = useState(c.trialEndsAt?.slice(0, 10) ?? '');
  const [paidUntil, setPaidUntil] = useState(c.paidUntil ?? '');
  const [suspended, setSuspended] = useState(c.status === 'suspended');
  const [note, setNote] = useState('');
  const [modules, setModules] = useState<Module[]>(c.planModules);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    null | { other: true } | { pay: PlatformInvoiceView } | { void: PlatformInvoiceView }
  >(null);
  const cur = plan?.currency ?? 'RWF';

  async function saveSubscription() {
    setBusy('sub');
    setError(null);
    const r = await api.patch<PlatformCompanyView[]>(`/api/platform/companies/${c.id}/subscription`, {
      ...(planId && planId !== c.planId ? { planId } : {}),
      ...(cycle !== c.cycle ? { cycle } : {}),
      ...(trial && trial !== c.trialEndsAt?.slice(0, 10) ? { trialEndsOn: trial } : {}),
      ...(paidUntil !== (c.paidUntil ?? '') ? { paidUntil: paidUntil || null } : {}),
      ...(suspended !== (c.status === 'suspended') ? { status: suspended ? 'suspended' : 'active' } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    onCompanies(r.data);
    setNote('');
    toast('Subscription saved');
  }

  async function saveModules() {
    setBusy('modules');
    const r = await api.patch<PlatformCompanyView[]>(`/api/platform/companies/${c.id}`, { planModules: modules });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    onCompanies(r.data);
    toast('Modules saved');
  }

  async function nextInvoice() {
    setBusy('next');
    setError(null);
    const r = await api.post<PlatformInvoiceView[]>(`/api/platform/companies/${c.id}/next-invoice`, { id: newId() });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    invoices.setData(r.data);
    toast('Invoice issued and emailed to the owner');
  }

  async function look() {
    setBusy('look');
    const r = await api.post<SessionView>(`/api/platform/companies/${c.id}/support`);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    session.enterSupport(r.data);
  }

  const reloadAll = async () => {
    invoices.reload();
    const l = await api.get<PlatformCompanyView[]>('/api/platform/companies');
    if (l.ok) onCompanies(l.data);
  };

  return (
    <Panel
      title={c.name}
      subtitle={`${c.ownerEmail ?? 'No owner'}, since ${dayLabel(c.createdAt.slice(0, 10), true)}`}
      onClose={onClose}
      wide
    >
      {error ? <Banner tone="error">{error}</Banner> : null}

      <Section title="Use">
        <div className={t.scroll}>
          <table className={t.table}>
            <tbody>
              <tr>
                <td>Where it stands</td>
                <td data-align="right">
                  <Badge tone={STATE_TONE[c.billing.state]}>{BILLING_STATE_LABEL[c.billing.state]}</Badge>
                </td>
              </tr>
              <tr>
                <td>Properties</td>
                <td data-align="right">
                  {c.properties}
                  {plan?.maxProperties ? ` of ${plan.maxProperties}` : ''}
                </td>
              </tr>
              <tr>
                <td>Rooms</td>
                <td data-align="right">
                  {c.rooms}
                  {plan?.maxRooms ? ` of ${plan.maxRooms}` : ''}
                </td>
              </tr>
              <tr>
                <td>People</td>
                <td data-align="right">{c.people}</td>
              </tr>
              <tr>
                <td>Stays made in the last 30 days</td>
                <td data-align="right">{c.staysLast30}</td>
              </tr>
              <tr>
                <td>Last active</td>
                <td data-align="right">{c.lastActivityAt ? ago(c.lastActivityAt) : 'Never'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Subscription">
        <SelectField
          label="Plan"
          value={planId}
          onChange={(e) => setPlanId(e.target.value)}
          options={[
            ...(c.planId ? [] : [{ value: '', label: 'None yet (the trial has every module)' }]),
            ...plans.map((p) => ({
              value: p.id,
              label: `${p.name}: ${money(p.monthlyPrice, p.currency)} a month${p.active ? '' : ' (no longer sold)'}`,
            })),
          ]}
        />
        <Segmented<BillingCycle>
          label="Billed"
          value={cycle}
          onChange={setCycle}
          options={[
            { value: 'monthly', label: 'Every month' },
            { value: 'yearly', label: 'Every year' },
          ]}
        />
        <TextField
          label="Free trial until"
          type="date"
          value={trial}
          onChange={(e) => setTrial(e.target.value)}
          hint="Move it later to give more trial days."
        />
        <TextField
          label="Paid until"
          type="date"
          value={paidUntil}
          onChange={(e) => setPaidUntil(e.target.value)}
          hint="Moves by itself when a subscription invoice is paid. Change it by hand only to correct it."
        />
        <Check
          label="Suspend this company"
          hint="Everyone in it is logged out and refused until it is switched back on."
          checked={suspended}
          onChange={setSuspended}
        />
        <TextField label="Why (kept in the platform activity)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div>
          <Button variant="primary" busy={busy === 'sub'} onClick={() => void saveSubscription()}>
            Save subscription
          </Button>
        </div>
      </Section>

      <Section title="Invoices">
        <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
          <Button busy={busy === 'next'} disabled={!c.planId} onClick={() => void nextInvoice()}>
            Issue the next subscription invoice
          </Button>
          <Button onClick={() => setDialog({ other: true })}>Other invoice</Button>
        </div>
        {!c.planId ? <p className={s.sub}>Choose a plan first: the price comes from it.</p> : null}
        {!invoices.data ? (
          <Spinner />
        ) : invoices.data.length ? (
          <InvoiceTable
            invoices={invoices.data}
            currency={cur}
            onPay={(i) => setDialog({ pay: i })}
            onVoid={(i) => setDialog({ void: i })}
          />
        ) : (
          <p className={s.sub}>No invoices yet.</p>
        )}
      </Section>

      <Section title="Modules">
        <p className={s.sub}>
          Normally the plan's{plan ? ` (${plan.name})` : ''}. Add or take one away for this company only; changing the
          plan puts the plan's back.
        </p>
        <div className={s.modules}>
          {OPTIONAL_MODULES.map((m) => (
            <Check
              key={m}
              label={MODULE_LABEL[m]}
              checked={modules.includes(m)}
              onChange={(on) => setModules(on ? [...modules, m] : modules.filter((x) => x !== m))}
            />
          ))}
        </div>
        <div>
          <Button busy={busy === 'modules'} onClick={() => void saveModules()}>
            Save modules
          </Button>
        </div>
      </Section>

      <Section title="Support access">
        {c.supportUntil ? (
          <>
            <p>The owner lets support look, read-only, until {dateTimeLabel(c.supportUntil)}.</p>
            <div>
              <Button icon={<Eye size={18} />} busy={busy === 'look'} onClick={() => void look()}>
                Open the company, read-only
              </Button>
            </div>
            <p className={s.sub}>The owner sees each look in their Activity. Guests' ID numbers stay hidden.</p>
          </>
        ) : (
          <p className={s.sub}>
            The owner has not allowed support access. They can in Settings, How we work, GuestsHouse support.
          </p>
        )}
      </Section>

      {dialog && 'other' in dialog ? (
        <OtherInvoiceDialog
          company={c}
          plan={plan}
          onClose={() => setDialog(null)}
          onDone={(l) => {
            invoices.setData(l);
            setDialog(null);
            toast('Invoice issued and emailed to the owner');
            void reloadAll();
          }}
        />
      ) : null}
      {dialog && 'pay' in dialog ? (
        <PaymentDialog
          invoice={dialog.pay}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast('Payment recorded');
            void reloadAll();
          }}
        />
      ) : null}
      {dialog && 'void' in dialog ? (
        <VoidDialog
          invoice={dialog.void}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast('Invoice cancelled');
            void reloadAll();
          }}
        />
      ) : null}
    </Panel>
  );
}

export function InvoiceTable({
  invoices,
  currency,
  withCompany,
  onPay,
  onVoid,
}: {
  invoices: PlatformInvoiceView[];
  currency: string;
  withCompany?: boolean;
  onPay: (i: PlatformInvoiceView) => void;
  onVoid: (i: PlatformInvoiceView) => void;
}) {
  return (
    <div className={t.scroll}>
      <table className={t.table}>
        <thead>
          <tr>
            <th>Invoice</th>
            {withCompany ? <th>Company</th> : null}
            <th>For</th>
            <th>Status</th>
            <th data-align="right">Amount</th>
            <th data-align="right">Paid</th>
            <th data-align="right">Due</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.id}>
              <td className={t.strong}>{i.number}</td>
              {withCompany ? <td>{i.companyName}</td> : null}
              <td>
                {i.description}
                {i.voidReason ? <div className={t.muted}>Cancelled: {i.voidReason}</div> : null}
              </td>
              <td>
                <Badge tone={i.status === 'paid' ? 'leaf' : i.status === 'open' ? 'ochre' : 'neutral'}>
                  {INVOICE_STATUS_LABEL[i.status]}
                </Badge>
              </td>
              <td data-align="right">{money(i.amount, i.currency || currency)}</td>
              <td data-align="right">{money(i.paid, i.currency || currency)}</td>
              <td data-align="right">{dayLabel(i.dueOn)}</td>
              <td data-align="right">
                {i.status === 'open' ? (
                  <span className={t.actions}>
                    <Button size="small" onClick={() => onPay(i)}>
                      Record payment
                    </Button>
                    {!i.paid ? (
                      <Button size="small" variant="ghost" onClick={() => onVoid(i)}>
                        Cancel
                      </Button>
                    ) : null}
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OtherInvoiceDialog({
  company,
  plan,
  onClose,
  onDone,
}: {
  company: PlatformCompanyView;
  plan: PlanView | undefined;
  onClose: () => void;
  onDone: (l: PlatformInvoiceView[]) => void;
}) {
  const [id] = useState(newId);
  const [kind, setKind] = useState<InvoiceKind>('setup');
  const [description, setDescription] = useState('Setting up GuestsHouse: rooms, prices, staff and training');
  const [amount, setAmount] = useState<number | ''>(plan?.setupFee || '');
  const [due, setDue] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={`New invoice for ${company.name}`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!amount || description.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              const r = await api.post<PlatformInvoiceView[]>('/api/platform/invoices', {
                id,
                companyId: company.id,
                kind,
                description: description.trim(),
                amount,
                dueOn: due,
              });
              setBusy(false);
              if (!r.ok) return setError(r.error);
              onDone(r.data);
            }}
          >
            Issue and email
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <SelectField
        label="Kind"
        value={kind}
        onChange={(e) => setKind(e.target.value as InvoiceKind)}
        options={INVOICE_KINDS.filter((k) => k !== 'subscription').map((k) => ({
          value: k,
          label: INVOICE_KIND_LABEL[k],
        }))}
      />
      <TextField label="For" value={description} onChange={(e) => setDescription(e.target.value)} />
      <MoneyField label="Amount" currency={plan?.currency ?? 'RWF'} value={amount} onChange={setAmount} />
      <TextField label="Due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
    </Dialog>
  );
}

export function PaymentDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: PlatformInvoiceView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [id, setId] = useState(newId);
  const left = invoice.amount - invoice.paid;
  const [amount, setAmount] = useState<number | ''>(left);
  const [method, setMethod] = useState<PlatformPaymentMethod>('mobile_money');
  const [reference, setReference] = useState('');
  const [day, setDay] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={`Payment for ${invoice.number}`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!amount}
            onClick={async () => {
              setBusy(true);
              const r = await api.post(`/api/platform/invoices/${invoice.id}/payments`, {
                id,
                amount,
                method,
                ...(reference.trim() ? { reference: reference.trim() } : {}),
                day,
              });
              setBusy(false);
              if (!r.ok) {
                setId(newId());
                return setError(r.fields?.amount ?? r.error);
              }
              onDone();
            }}
          >
            {amount ? `Record ${money(amount, invoice.currency)}` : 'Record'}
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <p className={s.sub}>
        {invoice.companyName}: {money(left, invoice.currency)} left to pay. Paying a subscription invoice in full moves
        "paid until" to {invoice.periodTo ? dayLabel(invoice.periodTo, true) : 'the end of its period'}.
      </p>
      <MoneyField label="Amount received" currency={invoice.currency} value={amount} onChange={setAmount} />
      <SelectField
        label="Paid by"
        value={method}
        onChange={(e) => setMethod(e.target.value as PlatformPaymentMethod)}
        options={PLATFORM_PAYMENT_METHODS.map((m) => ({ value: m, label: PLATFORM_PAYMENT_METHOD_LABEL[m] }))}
      />
      <TextField
        label="Reference (optional)"
        hint="The bank or mobile money transaction number."
        value={reference}
        onChange={(e) => setReference(e.target.value)}
      />
      <TextField label="Received on" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
    </Dialog>
  );
}

export function VoidDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: PlatformInvoiceView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={`Cancel ${invoice.number}?`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const r = await api.post(`/api/platform/invoices/${invoice.id}/void`, { reason: reason.trim() });
              setBusy(false);
              if (!r.ok) return setError(r.error);
              onDone();
            }}
          >
            Cancel the invoice
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <p>The company no longer owes it. The number stays used, so the list of invoices has no gaps.</p>
      <TextField label="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Dialog>
  );
}
