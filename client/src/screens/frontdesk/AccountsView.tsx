import { newId, PAYMENT_METHOD_LABEL, type AccountStatement, type AccountView } from '../../contracts';
import { Buildings, Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { PaymentForm } from '../../components/PaymentForm';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Empty,
  Grid2,
  MoneyField,
  Row,
  Rows,
  Section,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { ReasonDialog } from './StayPanel';

/** Company accounts: businesses whose guests' bills are sent to them and paid later. */
export function AccountsView() {
  const me = useMe();
  const list = useResource<AccountView[]>('/api/accounts');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<AccountView | 'new' | null>(null);
  const [now] = useState(() => Date.now());
  const live = (list.data ?? []).filter((a) => !a.archivedAt);
  const owed = live.reduce((s, a) => s + Math.max(0, a.owes), 0);
  return (
    <div className="stack">
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
        {me.canSomewhere('frontdesk:discount') ? (
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEditing('new')}>
            New company account
          </Button>
        ) : null}
        {owed > 0 ? <Badge tone="ochre">Companies owe {money(owed, me.currency)} in total</Badge> : null}
      </div>
      {list.error ? <Banner tone="error">{list.error}</Banner> : null}
      {!list.data ? <Spinner /> : null}
      {list.data && !live.length ? (
        <Empty title="No company accounts yet">
          Open one for a company that sends you guests and pays at the end of the month.
        </Empty>
      ) : null}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))',
          gap: 'var(--space-3)',
        }}
      >
        {live.map((a) => {
          const late = a.oldestUnpaidDay && (now - Date.parse(a.oldestUnpaidDay)) / 86_400_000 > a.paymentTermsDays;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setOpen(a.id)}
              style={{
                textAlign: 'left',
                border: '1px solid var(--line)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--surface)',
                padding: 'var(--space-4)',
                display: 'grid',
                gap: 6,
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Buildings size={22} weight="duotone" color="var(--brand)" aria-hidden />
                <strong style={{ flex: 1, fontSize: 'var(--text-lg)' }}>{a.name}</strong>
                {late ? <Badge tone="danger">Late</Badge> : null}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                {[a.contactName, a.phone].filter(Boolean).join(', ') || 'No contact yet'}, pays within{' '}
                {a.paymentTermsDays} days
              </span>
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{a.creditLimit ? `Limit ${money(a.creditLimit, me.currency)}` : 'No limit'}</span>
                <strong style={{ color: a.owes > 0 ? 'var(--ochre-strong)' : 'var(--leaf)' }}>
                  {a.owes > 0 ? `Owes ${money(a.owes, me.currency)}` : 'Nothing owed'}
                </strong>
              </span>
            </button>
          );
        })}
      </div>
      {editing ? (
        <AccountEditPanel
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      ) : null}
      {open ? (
        <AccountPanel
          id={open}
          onClose={() => setOpen(null)}
          onEdit={(a) => {
            setOpen(null);
            setEditing(a);
          }}
          onChanged={() => void list.reload()}
        />
      ) : null}
    </div>
  );
}

function AccountEditPanel({
  account,
  onClose,
  onSaved,
}: {
  account: AccountView | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [f, setF] = useState({
    name: account?.name ?? '',
    contactName: account?.contactName ?? '',
    phone: account?.phone ?? '',
    email: account?.email ?? '',
    taxNumber: account?.taxNumber ?? '',
    address: account?.address ?? '',
    creditLimit: (account?.creditLimit ?? 0) as number | '',
    paymentTermsDays: account?.paymentTermsDays ?? 30,
    notes: account?.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (archived?: boolean) => {
    setBusy(true);
    const body =
      archived !== undefined
        ? { archived }
        : { ...f, creditLimit: f.creditLimit === '' ? 0 : f.creditLimit, phone: f.phone || undefined };
    const r = account
      ? await api.patch<AccountView>(`/api/accounts/${account.id}`, body)
      : await api.post<AccountView>('/api/accounts', { id: newId(), ...body });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error);
    toast(archived ? 'Account closed' : 'Account saved');
    onSaved();
  };
  return (
    <Panel
      title={account ? account.name : 'New company account'}
      onClose={onClose}
      footer={
        <>
          {account ? (
            <Button variant="danger" onClick={() => void save(true)}>
              Close account
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Company name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Grid2>
        <TextField
          label="Contact person"
          value={f.contactName}
          onChange={(e) => setF({ ...f, contactName: e.target.value })}
        />
        <TextField label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </Grid2>
      <Grid2>
        <TextField
          label="Email for invoices"
          type="email"
          value={f.email}
          onChange={(e) => setF({ ...f, email: e.target.value })}
        />
        <TextField
          label="Tax number (TIN)"
          value={f.taxNumber}
          onChange={(e) => setF({ ...f, taxNumber: e.target.value })}
        />
      </Grid2>
      <TextField label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
      <Grid2>
        <MoneyField
          label="Credit limit"
          currency={me.currency}
          value={f.creditLimit}
          onChange={(v) => setF({ ...f, creditLimit: v })}
          hint="0 means no limit. Going over needs a manager."
        />
        <SelectField
          label="Pays within"
          value={String(f.paymentTermsDays)}
          onChange={(e) => setF({ ...f, paymentTermsDays: Number(e.target.value) })}
          options={[0, 7, 14, 30, 45, 60, 90].map((d) => ({ value: String(d), label: d ? `${d} days` : 'At once' }))}
        />
      </Grid2>
      <TextArea label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
    </Panel>
  );
}

function AccountPanel({
  id,
  onClose,
  onEdit,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onEdit: (a: AccountView) => void;
  onChanged: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const res = useResource<AccountStatement>(`/api/accounts/${id}/statement`);
  const [voiding, setVoiding] = useState<string | null>(null);
  const st = res.data;
  if (!st)
    return (
      <Panel title="Company account" onClose={onClose}>
        {res.error ? <Banner tone="error">{res.error}</Banner> : <Spinner />}
      </Panel>
    );
  const a = st.account;
  return (
    <Panel
      title={a.name}
      subtitle={[a.contactName, a.phone, a.email].filter(Boolean).join(', ')}
      onClose={onClose}
      wide
      headerExtra={
        me.canSomewhere('frontdesk:discount') ? (
          <Button size="small" onClick={() => onEdit(a)}>
            Edit
          </Button>
        ) : undefined
      }
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontWeight: 'var(--weight-bold)' }}>Owes now</span>
        <strong
          className="num"
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'var(--text-2xl)',
            color: a.owes > 0 ? 'var(--ochre-strong)' : 'var(--leaf)',
          }}
        >
          {money(a.owes, me.currency)}
        </strong>
      </div>
      {a.creditLimit > 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          Credit limit {money(a.creditLimit, me.currency)}, {money(Math.max(0, a.creditLimit - a.owes), me.currency)}{' '}
          left.
        </p>
      ) : null}
      {me.can('money:take_payment') && a.owes > 0 ? (
        <Section title="Record a payment from the company">
          <PaymentForm
            due={a.owes}
            submitLabel="Record payment"
            onPay={async (p) => {
              const r = await api.post<AccountStatement>(`/api/accounts/${id}/payments`, {
                ...p,
                propertyId: me.propertyId,
              });
              if (!r.ok) return r.error;
              res.setData(r.data);
              toast(`${money(p.amount, me.currency)} received from ${a.name}`);
              onChanged();
              return null;
            }}
          />
        </Section>
      ) : null}
      <Section title="Statement">
        {!st.lines.length ? (
          <p style={{ color: 'var(--text-muted)' }}>
            No bills sent to this account yet. At check-out, choose to send a guest's bill here.
          </p>
        ) : null}
        <Rows>
          {st.lines.map((l) => (
            <Row
              key={l.id}
              title={<span style={{ textDecoration: l.voided ? 'line-through' : undefined }}>{l.description}</span>}
              sub={`${dayLabel(l.day, true)}${l.kind === 'payment' ? '' : ', bill'}${l.voided ? ', cancelled' : ''}`}
              end={
                <span style={{ display: 'grid', justifyItems: 'end' }}>
                  <span style={{ color: l.kind === 'payment' ? 'var(--leaf)' : undefined }}>
                    {l.kind === 'payment' ? '−' : ''}
                    {money(l.amount, me.currency)}
                  </span>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    Balance {money(l.balance, me.currency)}
                  </span>
                  {l.kind === 'payment' && !l.voided && me.can('money:refund') ? (
                    <Button size="small" variant="ghost" onClick={() => setVoiding(l.id)}>
                      Cancel
                    </Button>
                  ) : null}
                </span>
              }
            />
          ))}
        </Rows>
      </Section>
      {voiding ? (
        <ReasonDialog
          title="Cancel this payment?"
          confirm="Cancel payment"
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            const r = await api.post<AccountStatement>(`/api/accounts/payments/${voiding}/void`, { reason });
            if (!r.ok) return r.error;
            res.setData(r.data);
            onChanged();
            return null;
          }}
        />
      ) : null}
      <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-faint)' }}>
        Payment methods accepted: {Object.values(PAYMENT_METHOD_LABEL).slice(1).join(', ')}.
      </p>
    </Panel>
  );
}
