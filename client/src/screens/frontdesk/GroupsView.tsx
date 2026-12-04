import {
  addDays,
  BOOKING_PAYER_LABEL,
  newId,
  type AccountView,
  type BookingPayer,
  type BookingView,
  type PropertyView,
  type RatesView,
} from '../../contracts';
import { Plus, UsersThree } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { StayCard } from '../../components/Cards';
import { Panel } from '../../components/Panel';
import { PaymentForm } from '../../components/PaymentForm';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  Grid2,
  Section,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api, query } from '../../lib/api';
import { dayLabel, money, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

/** Groups: several rooms under one name, one contact and maybe one bill. */
export function GroupsView({
  property,
  onOpenStay,
  refresh = 0,
}: {
  property: PropertyView | null;
  onOpenStay: (id: string) => void;
  /** Changes when a stay was changed elsewhere on the screen, so the group is read again. */
  refresh?: number;
}) {
  const me = useMe();
  const list = useResource<BookingView[]>(
    me.propertyId ? `/api/bookings${query({ propertyId: me.propertyId })}` : null,
  );
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack">
      {me.can('frontdesk:reserve') ? (
        <div>
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>
            New group booking
          </Button>
        </div>
      ) : null}
      {list.error ? <Banner tone="error">{list.error}</Banner> : null}
      {!list.data ? <Spinner /> : null}
      {list.data && !list.data.length ? (
        <Empty title="No groups coming">
          Weddings, tours and company teams booked together appear here until they leave.
        </Empty>
      ) : null}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))',
          gap: 'var(--space-3)',
        }}
      >
        {list.data?.map((b) => {
          const first = b.stays[0];
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setOpen(b.id)}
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
                <UsersThree size={22} weight="duotone" color="var(--brand)" aria-hidden />
                <strong style={{ flex: 1, fontSize: 'var(--text-lg)' }}>{b.name}</strong>
                <Badge>{b.reference}</Badge>
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                {b.stays.length} room{b.stays.length === 1 ? '' : 's'}
                {first ? `, ${dayLabel(first.arrival)} to ${dayLabel(first.departure)}` : ''}
                {b.contactName ? `, ${b.contactName}` : ''}
              </span>
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{b.payer === 'group' ? 'One bill' : 'Separate bills'}</span>
                <strong style={{ color: b.balance > 0 ? 'var(--ochre-strong)' : 'var(--leaf)' }}>
                  {b.balance > 0 ? `Owes ${money(b.balance, me.currency)}` : 'Settled'}
                </strong>
              </span>
            </button>
          );
        })}
      </div>
      {creating ? (
        <NewGroupPanel
          property={property}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            void list.reload();
            setOpen(id);
          }}
        />
      ) : null}
      {open ? (
        <GroupPanel
          id={open}
          refresh={refresh}
          onClose={() => setOpen(null)}
          onOpenStay={onOpenStay}
          onChanged={() => void list.reload()}
        />
      ) : null}
    </div>
  );
}

function NewGroupPanel({
  property,
  onClose,
  onDone,
}: {
  property: PropertyView | null;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    name: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    payer: 'group' as BookingPayer,
    accountId: '',
    ratePlanId: '',
    arrival: today,
    nights: 1,
    notes: '',
  });
  const [rooms, setRooms] = useState<string[]>([]);
  const [free, setFree] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const accounts = useResource<AccountView[]>('/api/accounts');
  const rates = useResource<RatesView>(me.propertyId ? `/api/rates${query({ propertyId: me.propertyId })}` : null);
  const departure = addDays(form.arrival, form.nights);
  useEffect(() => {
    void api
      .get<string[]>(
        `/api/frontdesk/free-rooms${query({ propertyId: me.propertyId, arrival: form.arrival, departure })}`,
      )
      .then((r) => {
        if (r.ok) {
          setFree(r.data);
          setRooms((sel) => sel.filter((x) => r.data.includes(x)));
        }
      });
  }, [form.arrival, departure, me.propertyId]);
  const all = (property?.rooms ?? []).filter((r) => !r.archivedAt);
  const typeName = (id: string) => property?.roomTypes.find((x) => x.id === id)?.name ?? '';

  async function save() {
    setError(null);
    if (!form.name.trim()) return setError('Give the group a name.');
    if (!rooms.length) return setError('Choose at least one room.');
    setBusy(true);
    const res = await api.post<BookingView>('/api/bookings', {
      id: newId(),
      propertyId: me.propertyId,
      name: form.name.trim(),
      ...(form.contactName.trim() ? { contactName: form.contactName.trim() } : {}),
      ...(form.contactPhone.trim() ? { contactPhone: form.contactPhone.trim() } : {}),
      ...(form.contactEmail.trim() ? { contactEmail: form.contactEmail.trim() } : {}),
      payer: form.payer,
      ...(form.accountId ? { accountId: form.accountId } : {}),
      ...(form.ratePlanId ? { ratePlanId: form.ratePlanId } : {}),
      arrival: form.arrival,
      departure,
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
      rooms: rooms.map((roomId) => ({ stayId: newId(), roomId, adults: 2 })),
    });
    setBusy(false);
    if (!res.ok) return setError(res.fields ? `${res.error} ${Object.values(res.fields).join(' ')}` : res.error);
    toast(`Group ${res.data.reference} booked: ${res.data.stays.length} rooms`);
    onDone(res.data.id);
  }

  return (
    <Panel
      title="New group booking"
      subtitle="Rooms are held under the organiser's name until each guest arrives."
      onClose={onClose}
      wide
      footer={
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Book {rooms.length || ''} room{rooms.length === 1 ? '' : 's'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Section title="Group">
        <TextField
          label="Group name"
          placeholder="Uwase wedding"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <Grid2>
          <TextField
            label="Organiser"
            value={form.contactName}
            onChange={(e) => setForm({ ...form, contactName: e.target.value })}
          />
          <TextField
            label="Organiser's phone"
            type="tel"
            value={form.contactPhone}
            onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
          />
        </Grid2>
        <TextField
          label="Organiser's email (optional)"
          type="email"
          value={form.contactEmail}
          onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
        />
        <SelectField
          label="Who pays"
          value={form.payer}
          onChange={(e) => setForm({ ...form, payer: e.target.value as BookingPayer })}
          options={(['group', 'each'] as BookingPayer[]).map((p) => ({ value: p, label: BOOKING_PAYER_LABEL[p] }))}
        />
        <SelectField
          label="Company account (optional)"
          hint="Bills can be sent to the company at check-out"
          value={form.accountId}
          onChange={(e) => setForm({ ...form, accountId: e.target.value })}
          options={[
            { value: '', label: 'None' },
            ...(accounts.data ?? []).filter((a) => !a.archivedAt).map((a) => ({ value: a.id, label: a.name })),
          ]}
        />
      </Section>
      <Section title="Dates and price">
        <Grid2>
          <TextField
            label="Arriving"
            type="date"
            min={today}
            value={form.arrival}
            onChange={(e) => e.target.value && setForm({ ...form, arrival: e.target.value })}
          />
          <SelectField
            label="Nights"
            value={String(form.nights)}
            onChange={(e) => setForm({ ...form, nights: Number(e.target.value) })}
            options={Array.from({ length: 30 }, (_, i) => ({ value: String(i + 1), label: nightsLabel(i + 1) }))}
          />
        </Grid2>
        <SelectField
          label="Rate"
          value={form.ratePlanId}
          onChange={(e) => setForm({ ...form, ratePlanId: e.target.value })}
          options={[
            { value: '', label: 'Standard (default rate)' },
            ...(rates.data?.plans ?? []).filter((p) => !p.archivedAt).map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </Section>
      <Section title={`Rooms (${rooms.length} chosen)`}>
        {free === null ? <Spinner label="Finding free rooms" /> : null}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: 'var(--space-2)',
          }}
        >
          {all.map((r) => {
            const isFree = free?.includes(r.id) ?? false;
            return (
              <Check
                key={r.id}
                label={`Room ${r.number}`}
                hint={isFree ? typeName(r.roomTypeId) : 'Taken those nights'}
                disabled={!isFree}
                checked={rooms.includes(r.id)}
                onChange={(on) => setRooms(on ? [...rooms, r.id] : rooms.filter((x) => x !== r.id))}
              />
            );
          })}
        </div>
      </Section>
      <TextArea
        label="Notes (optional)"
        value={form.notes}
        onChange={(e) => setForm({ ...form, notes: e.target.value })}
      />
    </Panel>
  );
}

function GroupPanel({
  id,
  refresh,
  onClose,
  onOpenStay,
  onChanged,
}: {
  id: string;
  refresh: number;
  onClose: () => void;
  onOpenStay: (id: string) => void;
  onChanged: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const res = useResource<BookingView>(`/api/bookings/${id}`);
  const reload = res.reload;
  useEffect(() => {
    if (refresh) void reload();
  }, [refresh, reload]);
  const [results, setResults] = useState<{ roomNumber: string; ok: boolean; reason: string | null }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const b = res.data;
  if (!b)
    return (
      <Panel title="Group" onClose={onClose}>
        {res.error ? <Banner tone="error">{res.error}</Banner> : <Spinner />}
      </Panel>
    );
  const run = async (what: 'checkin' | 'checkout', body: object = {}) => {
    setBusy(what);
    const r = await api.post<{
      booking: BookingView;
      results: { roomNumber: string; ok: boolean; reason: string | null }[];
    }>(`/api/bookings/${id}/${what}`, body);
    setBusy(null);
    if (!r.ok) return toast(r.error, 'error');
    res.setData(r.data.booking);
    setResults(r.data.results);
    const done = r.data.results.filter((x) => x.ok).length;
    toast(
      `${done} of ${r.data.results.length} room${r.data.results.length === 1 ? '' : 's'} ${what === 'checkin' ? 'checked in' : 'checked out'}`,
    );
    onChanged();
  };
  return (
    <Panel
      title={b.name}
      subtitle={`${b.reference}, ${b.stays.length} rooms${b.contactName ? `, organiser ${b.contactName}` : ''}`}
      onClose={onClose}
      wide
      footer={
        <>
          {me.can('frontdesk:checkin') && b.stays.some((s) => s.status === 'reserved') ? (
            <Button busy={busy === 'checkin'} onClick={() => void run('checkin')}>
              Check the group in
            </Button>
          ) : null}
          {me.can('frontdesk:checkout') && b.stays.some((s) => s.status === 'in_house') ? (
            <Button
              variant="primary"
              busy={busy === 'checkout'}
              onClick={() => void run('checkout', { toAccount: Boolean(b.accountId) })}
            >
              Check the group out
            </Button>
          ) : null}
        </>
      }
    >
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Badge tone="brand">{BOOKING_PAYER_LABEL[b.payer]}</Badge>
        {b.accountName ? <Badge tone="leaf">Billed to {b.accountName}</Badge> : null}
        {b.contactPhone ? <Badge>{b.contactPhone}</Badge> : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontWeight: 'var(--weight-bold)' }}>The group owes</span>
        <strong
          className="num"
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'var(--text-2xl)',
            color: b.balance > 0 ? 'var(--ochre-strong)' : 'var(--leaf)',
          }}
        >
          {money(Math.max(0, b.balance), me.currency)}
        </strong>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        Total for every room and night {money(b.total, me.currency)}, paid {money(b.paid, me.currency)}.
      </p>
      {results ? (
        <Banner tone={results.every((r) => r.ok) ? 'ok' : 'warn'}>
          {results
            .map((r) => `Room ${r.roomNumber}: ${(r.ok ? 'done' : (r.reason ?? 'not done')).replace(/\.$/, '')}.`)
            .join(' ')}
        </Banner>
      ) : null}
      {me.can('money:take_payment') && b.balance > 0 ? (
        <Section title="Payment for the group">
          <PaymentForm
            due={b.balance}
            onPay={async (p) => {
              const r = await api.post<BookingView>(`/api/bookings/${id}/payments`, p);
              if (!r.ok) return r.error;
              res.setData(r.data);
              toast(`${money(p.amount, me.currency)} received for the group`);
              onChanged();
              return null;
            }}
          />
        </Section>
      ) : null}
      <Section title="Rooms">
        <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
          {b.stays.map((s) => (
            <StayCard key={s.id} stay={s} onClick={() => onOpenStay(s.id)} />
          ))}
        </div>
      </Section>
      {b.notes ? <p style={{ color: 'var(--text-muted)' }}>{b.notes}</p> : null}
    </Panel>
  );
}
