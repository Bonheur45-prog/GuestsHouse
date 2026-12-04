import {
  CHARGE_KIND_LABEL,
  daysBetween,
  ID_TYPE_LABEL,
  ID_TYPES,
  type GuestView,
  type IdType,
  effectiveSettings,
  MANUAL_CHARGE_KINDS,
  newId,
  PAYMENT_METHOD_LABEL,
  STAY_SOURCE_LABEL,
  STAY_STATUS_LABEL,
  type ChargeKind,
  type PropertyView,
  type StayDetail,
  type StaySummary,
  RULES_METHOD_LABEL,
  type CancellationTerms,
} from '../../contracts';
import { ArrowsOut, EnvelopeSimple, Printer, X } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { DetailFrame } from '../../components/DetailFrame';
import { Skeleton, type Crumb } from '../../components/Page';
import { useRef, useState } from 'react';
import { Dialog } from '../../components/Panel';
import { PaymentForm } from '../../components/PaymentForm';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Grid2,
  MoneyField,
  Row,
  Rows,
  Section,
  Segmented,
  SelectField,
  TextField,
} from '../../components/ui';
import { api, query, write } from '../../lib/api';
import { dateTimeLabel, dayLabel, money, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { GuestIdCard } from '../../components/Cards';
import { Picture, PictureUpload } from '../../components/Picture';
import { Receipt } from './Receipt';
import type { SignaturePadHandle } from '../../components/SignaturePad';
import { emptyRules, finishRules, HouseRulesStep, rulesBody, rulesProblem, type RulesChoice } from './HouseRules';

type Tab = 'pay' | 'charge' | 'change';
type Detail = StayDetail & { lateCheckoutDue?: boolean };

/** One stay, start to finish: the bill, payments, extras, changes and check-out. */
/**
 * With no connection and no saved copy of this bill, the panel works from what the board
 * knows, so a guest can still be checked in or out and pay; the server settles it later.
 */
function fromSummary(s: StaySummary, currency: string): Detail {
  return {
    ...s,
    guest: {
      id: s.guestId,
      fullName: s.guestName,
      phone: s.guestPhone,
      email: null,
      idType: null,
      idNumber: null,
      idNumberHidden: false,
      nationality: null,
      notes: null,
      dateOfBirth: null,
      address: null,
      vip: s.vip,
      blocked: false,
      blockedReason: null,
      photo: s.guestPhoto,
      idPhoto: null,
    },
    notes: null,
    folio: {
      charges: [],
      payments: [],
      totalCharges: Math.max(0, s.balance),
      totalPaid: 0,
      balance: s.balance,
      expectedRoomTotal: 0,
    },
    movedFrom: [],
    currency,
    nightPrices: [],
    roomTypeName: '',
    roomPhoto: null,
    rules: null,
  };
}

export function StayPanel({
  stayId,
  property,
  onClose,
  onChanged,
  fallback,
  page,
}: {
  stayId: string;
  property: PropertyView | null;
  onClose: () => void;
  onChanged: () => void;
  fallback?: StaySummary | null;
  /** Show as a full page (/stays/:id) instead of the side panel. */
  page?: { crumbs: Crumb[] } | null;
}) {
  const navigate = useNavigate();
  const me = useMe();
  const toast = useToast();
  const res = useResource<Detail>(`/api/stays/${stayId}`, { cacheKey: `stay:${stayId}` });
  const [tab, setTab] = useState<Tab | null>(null);
  const [dialog, setDialog] = useState<null | 'checkout' | 'cancel' | { voidCharge: string } | { voidPayment: string }>(
    null,
  );
  const [printing, setPrinting] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const offlineCopy = !res.data && res.error && fallback ? fromSummary(fallback, me.currency) : null;
  const stay = res.data ?? offlineCopy;

  const after = (r: { ok: boolean; queued?: boolean; error?: string; data?: unknown }, done: string): string | null => {
    if (!r.ok) return r.error ?? 'That did not work.';
    if (r.queued) toast('Saved on this device. It will be sent when the connection returns.', 'queued');
    else {
      toast(done);
      if (r.data) res.setData(r.data as Detail);
    }
    onChanged();
    return null;
  };

  if (!stay) {
    return (
      <DetailFrame page={page} title="Stay" onClose={onClose}>
        {res.error ? <Banner tone="error">{res.error}</Banner> : <Skeleton lines={6} />}
      </DetailFrame>
    );
  }

  const live = stay.status === 'in_house' || stay.status === 'reserved';
  const nights = daysBetween(stay.arrival, stay.departure);
  const owed = stay.folio.balance;
  const stillToCome = stay.folio.expectedRoomTotal;
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const label = `${stay.guestName}, room ${stay.roomNumber}`;
  // Open on what is most likely next: payment while money is owed, otherwise extras.
  const activeTab: Tab =
    tab ??
    (me.can('money:take_payment') && owed + stillToCome > 0
      ? 'pay'
      : stay.status === 'in_house' && me.can('frontdesk:charge')
        ? 'charge'
        : 'change');

  const footer =
    stay.status === 'in_house' && me.can('frontdesk:checkout') ? (
      <Button variant={owed > 0 ? 'secondary' : 'primary'} onClick={() => setDialog('checkout')}>
        Check out
      </Button>
    ) : stay.status === 'reserved' && me.can('frontdesk:checkin') ? (
      <CheckInButton stay={stay} onDone={(r) => after(r, `${stay.guestName} checked in`)} />
    ) : null;

  return (
    <DetailFrame
      page={page}
      title={stay.guestName}
      subtitle={`Room ${stay.roomNumber}, ${dayLabel(stay.arrival)} to ${dayLabel(stay.departure)} (${nightsLabel(nights)})`}
      onClose={onClose}
      headerExtra={
        <>
          {!page ? (
            <Button
              variant="ghost"
              iconOnly
              icon={<ArrowsOut size={20} />}
              onClick={() => navigate(`/stays/${stay.id}`)}
            >
              Open as a page
            </Button>
          ) : null}
          <Button variant="ghost" iconOnly icon={<EnvelopeSimple size={20} />} onClick={() => setEmailing(true)}>
            Email the guest
          </Button>
          <Button variant="ghost" iconOnly icon={<Printer size={20} />} onClick={() => setPrinting(true)}>
            Print the bill
          </Button>
        </>
      }
      footer={footer}
      aside={
        <>
          <Section title="Guest">
            {stay.guest.blocked ? (
              <Banner tone="error">
                This guest is blocked{stay.guest.blockedReason ? `: ${stay.guest.blockedReason}` : '.'}
              </Banner>
            ) : null}
            <GuestIdCard guest={stay.guest} number={`Room ${stay.roomNumber}`} />
            {live && !offlineCopy && !me.offline && me.can('frontdesk:checkin') ? (
              <WhoIsStaying stay={stay} onDone={after} />
            ) : null}
            {!offlineCopy && !me.offline && me.canSomewhere('frontdesk:guests') ? (
              <PictureUpload
                kind="guest-photo"
                id={stay.guest.id}
                token={stay.guest.photo}
                label="portrait"
                capture="user"
                onChanged={() => void res.reload()}
              />
            ) : null}
            <Rows>
              {stay.rules ? (
                <Row
                  title="House rules accepted"
                  sub={`${RULES_METHOD_LABEL[stay.rules.method]}${stay.rules.signedName ? ` by ${stay.rules.signedName}` : ''}, ${dateTimeLabel(stay.rules.acceptedAt)}`}
                />
              ) : null}
              {stay.rules?.signature ? (
                <Picture
                  kind="signature"
                  id={stay.id}
                  token={stay.rules.signature}
                  alt={`Signature of ${stay.rules.signedName ?? stay.guestName}`}
                  style={{
                    width: '100%',
                    maxWidth: 320,
                    height: 110,
                    objectFit: 'contain',
                    background: 'var(--surface)',
                  }}
                />
              ) : null}
              {stay.notes ? <Row title="Notes" sub={stay.notes} /> : null}
              {stay.movedFrom.map((m) => (
                <Row key={m.at} title={`Moved from room ${m.roomNumber}`} sub={`${dateTimeLabel(m.at)}: ${m.reason}`} />
              ))}
            </Rows>
          </Section>
          {!offlineCopy ? <StayTimeline stay={stay} /> : null}
        </>
      }
    >
      {res.staleSince ? <Banner tone="warn">No connection: this is the bill as it was last seen.</Banner> : null}
      {offlineCopy ? (
        <Banner tone="warn">
          No connection, and this bill was not opened on this device before. You can still check in, check out and take
          payments; the full bill shows when the connection returns.
        </Banner>
      ) : null}
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        <Badge tone={stay.status === 'in_house' ? 'brand' : stay.status === 'reserved' ? 'ochre' : 'neutral'}>
          {STAY_STATUS_LABEL[stay.status]}
        </Badge>
        <Badge>{STAY_SOURCE_LABEL[stay.source]}</Badge>
        <Badge>
          {stay.adults + stay.children} guest{stay.adults + stay.children === 1 ? '' : 's'}
        </Badge>
        {stay.breakfastIncluded ? <Badge tone="leaf">Breakfast included</Badge> : null}
        {stay.lateCheckoutDue ? <Badge tone="ochre">Past check-out time</Badge> : null}
        {stay.bookingName ? <Badge tone="brand">Group: {stay.bookingName}</Badge> : null}
        {stay.accountName ? <Badge tone="brand">Billed to {stay.accountName}</Badge> : null}
        {stay.ratePlanName ? <Badge>{stay.ratePlanName}</Badge> : null}
        {stay.manualRate ? <Badge tone="ochre">Special price</Badge> : null}
      </div>

      <section style={{ display: 'grid', gap: 'var(--space-2)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontWeight: 'var(--weight-bold)' }}>
            {owed > 0 ? 'Owes now' : owed < 0 ? 'Paid ahead' : 'Bill is settled'}
          </span>
          <strong
            className="num"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'var(--text-2xl)',
              color: owed > 0 ? 'var(--ochre-strong)' : 'var(--leaf)',
            }}
          >
            {money(Math.abs(owed), stay.currency)}
          </strong>
        </div>
        {live && stillToCome > 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
            Nights still to come add {money(stillToCome, stay.currency)} at {money(stay.nightlyRate, stay.currency)} a
            night.
          </p>
        ) : null}
      </section>

      {live ? (
        <section style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <Segmented<Tab>
            label="Do"
            value={activeTab}
            onChange={setTab}
            options={[
              ...(me.can('money:take_payment') ? [{ value: 'pay' as Tab, label: 'Take payment' }] : []),
              ...(me.can('frontdesk:charge') && stay.status === 'in_house'
                ? [{ value: 'charge' as Tab, label: 'Add to bill' }]
                : []),
              { value: 'change' as Tab, label: 'Change stay' },
            ]}
          />
          {activeTab === 'pay' && me.can('money:take_payment') ? (
            <PaymentForm
              due={Math.max(0, owed)}
              allowMore={Math.max(0, owed + stillToCome)}
              momo={{
                stayId: stay.id,
                phone: stay.guest.phone,
                onPaid: () => {
                  void res.reload();
                  onChanged();
                  toast('MTN MoMo payment received');
                },
              }}
              onPay={async (p) =>
                after(
                  await write<StayDetail>(
                    'payment.create',
                    `Payment ${money(p.amount, stay.currency)}: ${label}`,
                    'POST',
                    '/api/payments',
                    { ...p, stayId: stay.id },
                  ),
                  `${money(p.amount, stay.currency)} received`,
                )
              }
            />
          ) : null}
          {activeTab === 'charge' && stay.status === 'in_house' ? <ChargeForm stay={stay} onDone={after} /> : null}
          {activeTab === 'change' ? (
            <ChangeStay stay={stay} property={property} onDone={after} onCancel={() => setDialog('cancel')} />
          ) : null}
        </section>
      ) : null}

      <Section title="Bill">
        <Rows>
          {stay.folio.charges.map((c) => (
            <Row
              key={c.id}
              title={<span style={{ textDecoration: c.voidedAt ? 'line-through' : undefined }}>{c.description}</span>}
              sub={
                c.voidedAt
                  ? `Cancelled: ${c.voidReason}`
                  : `${CHARGE_KIND_LABEL[c.kind]}, ${dayLabel(c.day)}${c.createdByName ? `, by ${c.createdByName}` : ''}`
              }
              end={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ color: c.voidedAt ? 'var(--text-faint)' : undefined }}>
                    {money(c.amount, stay.currency)}
                  </span>
                  {!c.voidedAt && me.can('frontdesk:void_charge') && !me.offline ? (
                    <Button
                      size="small"
                      variant="ghost"
                      iconOnly
                      icon={<X size={16} />}
                      onClick={() => setDialog({ voidCharge: c.id })}
                    >
                      Cancel this charge
                    </Button>
                  ) : null}
                </span>
              }
            />
          ))}
          {stay.folio.payments.map((p) => (
            <Row
              key={p.id}
              title={
                <span style={{ textDecoration: p.voidedAt ? 'line-through' : undefined }}>
                  {PAYMENT_METHOD_LABEL[p.method]} payment
                </span>
              }
              sub={
                p.voidedAt
                  ? `Cancelled: ${p.voidReason}`
                  : `${dateTimeLabel(p.createdAt)}${p.reference ? `, ref ${p.reference}` : ''}${p.createdByName ? `, by ${p.createdByName}` : ''}`
              }
              end={
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    color: p.voidedAt ? 'var(--text-faint)' : 'var(--leaf)',
                  }}
                >
                  −{money(p.amount, stay.currency)}
                  {!p.voidedAt && me.can('money:refund') && !me.offline ? (
                    <Button
                      size="small"
                      variant="ghost"
                      iconOnly
                      icon={<X size={16} />}
                      onClick={() => setDialog({ voidPayment: p.id })}
                    >
                      Cancel this payment
                    </Button>
                  ) : null}
                </span>
              }
            />
          ))}
          {!stay.folio.charges.length && !stay.folio.payments.length ? (
            <p style={{ color: 'var(--text-muted)' }}>
              Nothing on the bill yet. Nights are added from the day the guest arrives.
            </p>
          ) : null}
        </Rows>
        <div style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)' }}>
          <Line label="Charged" value={money(stay.folio.totalCharges, stay.currency)} />
          <Line label="Paid" value={money(stay.folio.totalPaid, stay.currency)} />
        </div>
      </Section>

      {stay.nightPrices.length > 1 && new Set(stay.nightPrices.map((n) => n.amount)).size > 1 ? (
        <Section title="Price per night">
          <Rows>
            {stay.nightPrices.map((n) => (
              <Row
                key={n.night}
                title={dayLabel(n.night)}
                end={<span className="num">{money(n.amount, stay.currency)}</span>}
              />
            ))}
          </Rows>
        </Section>
      ) : null}

      {dialog === 'checkout' ? (
        <CheckoutDialog
          stay={stay}
          lateFee={settings.lateCheckoutFee}
          lateDue={Boolean(stay.lateCheckoutDue)}
          onClose={() => setDialog(null)}
          accountName={stay.accountId ? stay.accountName : null}
          onDone={(r) => {
            const problem = after(r, `${stay.guestName} checked out. Room ${stay.roomNumber} needs cleaning.`);
            if (!problem) setDialog(null);
            return problem;
          }}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <CancelDialog stay={stay} onClose={() => setDialog(null)} onDone={(r, msg) => after(r, msg)} />
      ) : null}
      {dialog && typeof dialog === 'object' && 'voidCharge' in dialog ? (
        <ReasonDialog
          title="Cancel this charge?"
          confirm="Cancel charge"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) =>
            after(await api.post<StayDetail>(`/api/charges/${dialog.voidCharge}/void`, { reason }), 'Charge cancelled')
          }
        />
      ) : null}
      {dialog && typeof dialog === 'object' && 'voidPayment' in dialog ? (
        <ReasonDialog
          title="Cancel this payment?"
          confirm="Cancel payment"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) =>
            after(
              await api.post<StayDetail>(`/api/payments/${dialog.voidPayment}/void`, { reason }),
              'Payment cancelled',
            )
          }
        />
      ) : null}
      {printing ? <Receipt stay={stay} onDone={() => setPrinting(false)} /> : null}
      {emailing ? <EmailStay stay={stay} onClose={() => setEmailing(false)} /> : null}
    </DetailFrame>
  );
}

/** What happened to this stay, newest first, from the bill and the stay itself. */
function StayTimeline({ stay }: { stay: StayDetail }) {
  const events: { at: string; title: string; sub?: string }[] = [];
  if (stay.checkedInAt) events.push({ at: stay.checkedInAt, title: 'Checked in' });
  if (stay.checkedOutAt) events.push({ at: stay.checkedOutAt, title: 'Checked out' });
  for (const m of stay.movedFrom) events.push({ at: m.at, title: `Moved from room ${m.roomNumber}`, sub: m.reason });
  for (const p of stay.folio.payments) {
    events.push({
      at: p.createdAt,
      title: `${PAYMENT_METHOD_LABEL[p.method]} payment of ${money(p.amount, stay.currency)}`,
      sub: p.createdByName ? `By ${p.createdByName}` : undefined,
    });
    if (p.voidedAt) events.push({ at: p.voidedAt, title: 'Payment cancelled', sub: p.voidReason ?? undefined });
  }
  for (const c of stay.folio.charges)
    if (c.voidedAt)
      events.push({ at: c.voidedAt, title: `Charge cancelled: ${c.description}`, sub: c.voidReason ?? undefined });
  events.sort((a, b) => b.at.localeCompare(a.at));
  if (!events.length) return null;
  return (
    <Section title="What happened">
      <Rows>
        {events.map((e, i) => (
          <Row key={`${e.at}${i}`} title={e.title} sub={[dateTimeLabel(e.at), e.sub].filter(Boolean).join(': ')} />
        ))}
      </Rows>
    </Section>
  );
}

/**
 * Put the real guest on a stay: in a group, every room starts under the organiser's name
 * until each guest arrives and shows their ID.
 */
function WhoIsStaying({
  stay,
  onDone,
}: {
  stay: StayDetail;
  onDone: (r: { ok: boolean; error?: string; data?: unknown }, done: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<GuestView[]>([]);
  const [g, setG] = useState({
    fullName: '',
    phone: '',
    idType: 'national_id' as IdType,
    idNumber: '',
    nationality: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (body: object, who: string) => {
    setBusy(true);
    const r = await api.post<StayDetail>(`/api/stays/${stay.id}/guest`, body);
    setBusy(false);
    const problem = onDone(
      r.ok ? r : { ok: false, error: r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error },
      `${who} is now the guest in room ${stay.roomNumber}`,
    );
    setError(problem);
    if (!problem) setOpen(false);
  };
  if (!open)
    return (
      <Button size="small" onClick={() => setOpen(true)}>
        {stay.bookingId ? 'Name the guest in this room' : 'Someone else is staying'}
      </Button>
    );
  return (
    <div
      style={{
        display: 'grid',
        gap: 'var(--space-3)',
        padding: 'var(--space-4)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--radius-md)',
      }}
    >
      <strong>Who is staying in room {stay.roomNumber}?</strong>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Returning guest?"
        placeholder="Search by name or phone"
        value={search}
        onChange={async (e) => {
          setSearch(e.target.value);
          const term = e.target.value.trim();
          if (term.length < 2) return setMatches([]);
          const r = await api.get<GuestView[]>(`/api/guests?q=${encodeURIComponent(term)}`);
          if (r.ok) setMatches(r.data.slice(0, 5));
        }}
      />
      {matches.length ? (
        <Rows>
          {matches.map((m) => (
            <Row
              key={m.id}
              title={m.fullName}
              sub={m.phone ?? undefined}
              onClick={() => void send({ guestId: m.id }, m.fullName)}
            />
          ))}
        </Rows>
      ) : null}
      <TextField label="Full name" value={g.fullName} onChange={(e) => setG({ ...g, fullName: e.target.value })} />
      <Grid2>
        <TextField
          label="Phone (optional)"
          type="tel"
          value={g.phone}
          onChange={(e) => setG({ ...g, phone: e.target.value })}
        />
        <TextField
          label="Nationality (optional)"
          value={g.nationality}
          onChange={(e) => setG({ ...g, nationality: e.target.value })}
        />
      </Grid2>
      <Grid2>
        <SelectField
          label="ID document"
          value={g.idType}
          onChange={(e) => setG({ ...g, idType: e.target.value as IdType })}
          options={ID_TYPES.map((x) => ({ value: x, label: ID_TYPE_LABEL[x] }))}
        />
        <TextField label="ID number" value={g.idNumber} onChange={(e) => setG({ ...g, idNumber: e.target.value })} />
      </Grid2>
      <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button onClick={() => setOpen(false)}>Back</Button>
        <Button
          variant="primary"
          busy={busy}
          disabled={g.fullName.trim().length < 2}
          onClick={() =>
            void send(
              {
                guest: {
                  id: newId(),
                  fullName: g.fullName.trim(),
                  ...(g.phone.trim() ? { phone: g.phone.trim() } : {}),
                  ...(g.nationality.trim() ? { nationality: g.nationality.trim() } : {}),
                  ...(g.idNumber.trim() ? { idType: g.idType, idNumber: g.idNumber.trim() } : {}),
                },
              },
              g.fullName.trim(),
            )
          }
        >
          Save guest
        </Button>
      </div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

function CheckInButton({
  stay,
  onDone,
}: {
  stay: StayDetail;
  onDone: (r: { ok: boolean; queued?: boolean; error?: string; data?: unknown }) => string | null;
}) {
  const me = useMe();
  const toast = useToast();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const needsId = settings.requireGuestId && !stay.guest.idNumber && !stay.guest.idNumberHidden;
  // The house rules are asked for once: a stay that already accepted them goes straight in.
  const houseRules = stay.rules ? '' : settings.houseRules.trim();
  const [asking, setAsking] = useState(false);
  const [idNumber, setIdNumber] = useState('');
  const [choice, setChoice] = useState<RulesChoice>(() => emptyRules(stay.guestName));
  const pad = useRef<SignaturePadHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rulesIssue = houseRules ? rulesProblem(choice, stay.guest.email) : null;
  const blocked = (needsId && !idNumber.trim()) || Boolean(houseRules && settings.houseRulesRequired && rulesIssue);
  const go = async () => {
    setBusy(true);
    const withRules = Boolean(houseRules && !rulesIssue);
    const r = await write<StayDetail>(
      'stay.checkin',
      `Check-in: ${stay.guestName}, room ${stay.roomNumber}`,
      'POST',
      `/api/stays/${stay.id}/checkin`,
      { ...(idNumber ? { idNumber } : {}), ...(withRules ? { rules: rulesBody(choice) } : {}) },
    );
    if (r.ok && !r.queued && withRules) {
      const done = await finishRules(stay.id, choice, pad.current);
      if (done.message) toast(done.message, done.ok ? undefined : 'error');
    }
    setBusy(false);
    const problem = onDone(r);
    if (problem) setError(problem);
    else setAsking(false);
  };
  return (
    <>
      <Button variant="primary" busy={busy} onClick={() => (needsId || houseRules ? setAsking(true) : void go())}>
        Check in
      </Button>
      {asking ? (
        <Dialog
          title={`Check in ${stay.guestName}`}
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button onClick={() => setAsking(false)}>Back</Button>
              <Button variant="primary" busy={busy} disabled={blocked} onClick={() => void go()}>
                Check in to room {stay.roomNumber}
              </Button>
            </>
          }
        >
          {needsId ? (
            <TextField
              label={`${stay.guestName}'s ID number`}
              value={idNumber}
              autoFocus
              onChange={(e) => setIdNumber(e.target.value)}
            />
          ) : null}
          {houseRules ? (
            <HouseRulesStep
              rules={houseRules}
              choice={choice}
              onChange={setChoice}
              guestEmail={stay.guest.email}
              padRef={pad}
              required={settings.houseRulesRequired}
            />
          ) : null}
          {error ? <Banner tone="error">{error}</Banner> : null}
        </Dialog>
      ) : null}
    </>
  );
}

function ChargeForm({
  stay,
  onDone,
}: {
  stay: StayDetail;
  onDone: (r: { ok: boolean; queued?: boolean; error?: string; data?: unknown }, msg: string) => string | null;
}) {
  const me = useMe();
  const [kind, setKind] = useState<ChargeKind>('food');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [amount, setAmount] = useState<number | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      style={{ display: 'grid', gap: 'var(--space-4)' }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!description.trim()) return setError('Say what it is for.');
        if (amount === '' || amount <= 0) return setError('Enter the price.');
        setBusy(true);
        const r = await write<StayDetail>(
          'charge.create',
          `${description} on room ${stay.roomNumber}`,
          'POST',
          `/api/stays/${stay.id}/charges`,
          {
            id: newId(),
            kind,
            description: description.trim(),
            quantity,
            unitAmount: amount,
          },
        );
        setBusy(false);
        const problem = onDone(r, `${description.trim()} added to the bill`);
        setError(problem);
        if (!problem) {
          setDescription('');
          setAmount('');
          setQuantity(1);
        }
      }}
    >
      <Segmented<ChargeKind>
        label="Kind"
        value={kind}
        onChange={setKind}
        options={MANUAL_CHARGE_KINDS.map((k) => ({ value: k, label: CHARGE_KIND_LABEL[k] }))}
      />
      <TextField
        label="What for"
        placeholder="Two bottles of water"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <Grid2>
        <SelectField
          label="How many"
          value={String(quantity)}
          onChange={(e) => setQuantity(Number(e.target.value))}
          options={Array.from({ length: 20 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
        />
        <MoneyField label="Price each" currency={me.currency} value={amount} onChange={setAmount} />
      </Grid2>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Button type="submit" variant="primary" busy={busy}>
        Add {amount ? money(Number(amount) * quantity, stay.currency) : ''} to the bill
      </Button>
    </form>
  );
}

function ChangeStay({
  stay,
  property,
  onDone,
  onCancel,
}: {
  stay: StayDetail;
  property: PropertyView | null;
  onDone: (r: { ok: boolean; queued?: boolean; error?: string; data?: unknown }, msg: string) => string | null;
  onCancel: () => void;
}) {
  const me = useMe();
  const [departure, setDeparture] = useState(stay.departure);
  const [roomId, setRoomId] = useState('');
  const [reason, setReason] = useState('');
  const [rate, setRate] = useState<number | ''>(stay.nightlyRate);
  const [rateReason, setRateReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (
    what: string,
    call: () => Promise<{ ok: boolean; error?: string; data?: unknown }>,
    msg: string,
  ) => {
    setBusy(what);
    const r = await call();
    setBusy(null);
    setError(onDone(r, msg));
  };
  const rooms = (property?.rooms ?? []).filter(
    (r) => !r.archivedAt && r.id !== stay.roomId && r.status !== 'out_of_order',
  );
  if (me.offline) return <Banner tone="warn">Changing dates, rooms or prices needs a connection.</Banner>;
  return (
    <div className="stack">
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <TextField
          label="Leaving on"
          type="date"
          min={stay.arrival}
          value={departure}
          onChange={(e) => setDeparture(e.target.value)}
          hint={`Now ${dayLabel(stay.departure)}`}
        />
        <Button
          busy={busy === 'dates'}
          disabled={departure === stay.departure}
          onClick={() =>
            void run(
              'dates',
              () => api.post(`/api/stays/${stay.id}/extend`, { departure }),
              departure > stay.departure ? 'Stay extended' : 'Stay shortened',
            )
          }
        >
          Change the leaving day
        </Button>
      </div>
      {me.can('frontdesk:checkin') ? (
        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
          <SelectField
            label="Move to room"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            options={[{ value: '', label: 'Choose a room' }, ...rooms.map((r) => ({ value: r.id, label: r.number }))]}
          />
          <TextField
            label="Why"
            placeholder="Broken shower"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            busy={busy === 'move'}
            disabled={!roomId || reason.trim().length < 3}
            onClick={() =>
              void run(
                'move',
                () => api.post(`/api/stays/${stay.id}/move`, { roomId, reason: reason.trim(), keepRate: true }),
                'Guest moved',
              )
            }
          >
            Move the guest
          </Button>
        </div>
      ) : null}
      {me.can('frontdesk:discount') ? (
        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
          <MoneyField
            label="Price a night"
            currency={stay.currency}
            value={rate}
            onChange={setRate}
            hint="Applies to nights not yet on the bill"
          />
          <TextField
            label="Why"
            placeholder="Long stay discount"
            value={rateReason}
            onChange={(e) => setRateReason(e.target.value)}
          />
          <Button
            busy={busy === 'rate'}
            disabled={rate === '' || rate === stay.nightlyRate || rateReason.trim().length < 3}
            onClick={() =>
              void run(
                'rate',
                () => api.post(`/api/stays/${stay.id}/rate`, { nightlyRate: rate, reason: rateReason.trim() }),
                'Price changed',
              )
            }
          >
            Change the price
          </Button>
        </div>
      ) : null}
      {stay.status === 'reserved' && me.can('frontdesk:reserve') ? (
        <Button variant="danger" onClick={onCancel}>
          Cancel the reservation
        </Button>
      ) : null}
    </div>
  );
}

function CheckoutDialog({
  stay,
  lateFee,
  lateDue,
  accountName,
  onClose,
  onDone,
}: {
  stay: StayDetail;
  lateFee: number;
  lateDue: boolean;
  accountName: string | null;
  onClose: () => void;
  onDone: (r: { ok: boolean; queued?: boolean; error?: string; data?: unknown }) => string | null;
}) {
  const me = useMe();
  const toast = useToast();
  const [addFee, setAddFee] = useState(lateDue && lateFee > 0);
  const [sendReceipt, setSendReceipt] = useState(Boolean(stay.guest.email));
  const [allow, setAllow] = useState(false);
  const [toAccount, setToAccount] = useState(Boolean(accountName));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const owes = stay.folio.balance + (addFee ? lateFee : 0);
  return (
    <Dialog
      title={`Check out ${stay.guestName}?`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={owes > 0 && !(accountName && toAccount) && !(allow && reason.trim().length >= 3)}
            onClick={async () => {
              setBusy(true);
              const r = await write<StayDetail>(
                'stay.checkout',
                `Check-out: ${stay.guestName}, room ${stay.roomNumber}`,
                'POST',
                `/api/stays/${stay.id}/checkout`,
                {
                  lateFee: addFee,
                  toAccount: owes > 0 && Boolean(accountName) && toAccount,
                  allowBalance: owes > 0 && !(accountName && toAccount) && allow,
                  ...(owes > 0 && !(accountName && toAccount) && allow ? { reason: reason.trim() } : {}),
                },
              );
              // The receipt goes out after the check-out is saved; the toast says whether it went.
              if (r.ok && !r.queued && sendReceipt && stay.guest.email) {
                const sent = await api.post<{ to: string }>(`/api/stays/${stay.id}/email`, { kind: 'receipt' });
                toast(
                  sent.ok ? `Receipt sent to ${sent.data.to}` : `The receipt was not sent: ${sent.error}`,
                  sent.ok ? undefined : 'error',
                );
              }
              setBusy(false);
              setError(onDone(r));
            }}
          >
            Check out
          </Button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)' }}>
        <Line label="Charged" value={money(stay.folio.totalCharges + (addFee ? lateFee : 0), stay.currency)} />
        <Line label="Paid" value={money(stay.folio.totalPaid, stay.currency)} />
        <Line label={owes > 0 ? 'Still owed' : 'Owed'} value={money(Math.max(0, owes), stay.currency)} />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 'var(--space-2)' }}>
        <legend style={{ fontWeight: 'var(--weight-bold)', marginBottom: 'var(--space-2)' }}>
          Before the guest leaves
        </legend>
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          A reminder for the desk: ask for the key, and check the room for anything used or broken that is not on the
          bill yet (add it first with &ldquo;Add to bill&rdquo;).
        </p>
      </fieldset>
      {lateFee > 0 ? (
        <Check
          label={`Add the late check-out fee (${money(lateFee, stay.currency)})`}
          checked={addFee}
          onChange={setAddFee}
          hint={lateDue ? 'The guest is past check-out time.' : undefined}
        />
      ) : null}
      {owes > 0 && accountName ? (
        <Check
          label={`Send ${money(owes, stay.currency)} to ${accountName}`}
          hint="The company pays it later from its account. Over its credit limit, a manager must agree."
          checked={toAccount}
          onChange={setToAccount}
        />
      ) : null}
      {owes > 0 && accountName && toAccount ? (
        <p>The guest leaves owing nothing; {accountName} owes the bill. The room will be marked for cleaning.</p>
      ) : owes > 0 ? (
        <>
          <Banner tone="warn">
            The guest owes {money(owes, stay.currency)}. Take the payment first
            {me.can('frontdesk:discount') ? ', or let them leave owing it.' : '.'}
          </Banner>
          {me.can('frontdesk:discount') ? (
            <>
              <Check label="Let the guest leave owing this" checked={allow} onChange={setAllow} />
              {allow ? (
                <TextField
                  label="Why"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Company pays at the end of the month"
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <p>The bill is settled. The room will be marked for cleaning.</p>
      )}
      {stay.guest.email ? (
        <Check label={`Email the receipt to ${stay.guest.email}`} checked={sendReceipt} onChange={setSendReceipt} />
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}

/**
 * Cancel a reservation, or mark a guest who never came. Shows what the property's rules charge
 * before anything is done; someone with the discount right may waive it (recorded).
 */
function CancelDialog({
  stay,
  onClose,
  onDone,
}: {
  stay: StayDetail;
  onClose: () => void;
  onDone: (r: { ok: boolean; error?: string; data?: unknown }, done: string) => string | null;
}) {
  const me = useMe();
  const [reason, setReason] = useState('');
  const [noShow, setNoShow] = useState(false);
  const [waive, setWaive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const terms = useResource<CancellationTerms>(`/api/stays/${stay.id}/cancellation${query({ noShow })}`);
  const t = terms.data;
  const fee = t && !waive ? t.fee : 0;
  const back = t ? t.paid - fee : 0;
  return (
    <Dialog
      title={noShow ? 'Mark as no-show?' : 'Cancel this reservation?'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={reason.trim().length < 3 || !t}
            onClick={async () => {
              setBusy(true);
              const r = await api.post<StayDetail>(`/api/stays/${stay.id}/cancel`, {
                reason: reason.trim(),
                noShow,
                ...(waive ? { waiveFee: true } : {}),
              });
              setBusy(false);
              const problem = onDone(r, noShow ? 'Marked as no-show' : 'Reservation cancelled');
              if (problem) setError(problem);
              else onClose();
            }}
          >
            {noShow ? 'Mark as no-show' : 'Cancel reservation'}
          </Button>
        </>
      }
    >
      <Check label="The guest did not come (no show)" checked={noShow} onChange={setNoShow} />
      {terms.error ? <Banner tone="error">{terms.error}</Banner> : null}
      {!t && !terms.error ? <Skeleton lines={2} /> : null}
      {t ? (
        <div style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)' }}>
          <Line label={noShow ? 'No-show fee' : 'Cancellation fee'} value={money(t.fee, t.currency)} />
          <span style={{ color: 'var(--text-muted)', marginTop: -2 }}>{t.why}</span>
          {t.paid ? <Line label="Already paid" value={money(t.paid, t.currency)} /> : null}
          {t.fee || t.paid ? (
            <Line
              label={back > 0 ? 'Paid beyond the fee' : back < 0 ? 'The guest will owe' : 'Nothing left to settle'}
              value={money(Math.abs(back), t.currency)}
            />
          ) : null}
        </div>
      ) : null}
      {t && t.fee > 0 && me.can('frontdesk:discount') ? (
        <Check
          label="Waive the fee"
          hint="Nothing is charged. Recorded with your name and the reason."
          checked={waive}
          onChange={setWaive}
        />
      ) : null}
      {back > 0 ? (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Money paid beyond the fee stays on the bill as paid ahead. To give it back, cancel that payment from the bill.
        </p>
      ) : null}
      <TextField
        label="Why"
        hint="Recorded with your name"
        value={reason}
        autoFocus
        onChange={(e) => setReason(e.target.value)}
      />
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}

function ReasonDialog({
  title,
  confirm,
  onClose,
  onConfirm,
  extra,
}: {
  title: string;
  confirm: string;
  onClose: () => void;
  onConfirm: (reason: string, flag: boolean) => Promise<string | null>;
  extra?: (flag: boolean, setFlag: (v: boolean) => void) => React.ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [flag, setFlag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const problem = await onConfirm(reason.trim(), flag);
              setBusy(false);
              if (problem) setError(problem);
              else onClose();
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <TextField
        label="Why"
        hint="Recorded with your name"
        value={reason}
        autoFocus
        onChange={(e) => setReason(e.target.value)}
      />
      {extra?.(flag, setFlag)}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}

export { ReasonDialog };

/** Emails the bill, or the booking confirmation of a reservation. "Sent" only when the server says so. */
function EmailStay({ stay, onClose }: { stay: StayDetail; onClose: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<'receipt' | 'confirmation'>(stay.status === 'reserved' ? 'confirmation' : 'receipt');
  const [to, setTo] = useState(stay.guest.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    const r = await api.post<{ to: string }>(`/api/stays/${stay.id}/email`, {
      kind,
      ...(to.trim() ? { to: to.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) return setError(r.fields?.to ?? r.error);
    toast(`Email sent to ${r.data.to}`);
    onClose();
  }
  return (
    <Dialog
      title="Email the guest"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button variant="primary" busy={busy} disabled={!to.trim()} onClick={() => void send()}>
            Send
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Segmented<'receipt' | 'confirmation'>
        label="What to send"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'receipt', label: 'The bill' },
          { value: 'confirmation', label: 'Booking confirmation' },
        ]}
      />
      <TextField
        label="Email address"
        type="email"
        hint={stay.guest.email ? undefined : 'This guest has no email address on file.'}
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
    </Dialog>
  );
}
