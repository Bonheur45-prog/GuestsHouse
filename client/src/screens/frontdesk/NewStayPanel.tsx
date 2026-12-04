import {
  addDays,
  daysBetween,
  effectiveSettings,
  ID_TYPE_LABEL,
  ID_TYPES,
  newId,
  PAYMENT_METHOD_LABEL,
  STAY_SOURCE_LABEL,
  STAY_SOURCES,
  stayBody,
  type BoardView,
  type GuestView,
  type IdType,
  type PaymentMethod,
  type PropertyView,
  type AccountView,
  type QuoteView,
  type RatesView,
  type StayDetail,
  type StaySource,
} from '../../contracts';
import { Camera, Minus, Plus, UserCircle } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SignaturePadHandle } from '../../components/SignaturePad';
import { shrinkPicture } from '../../lib/pictures';
import { emptyRules, finishRules, HouseRulesStep, rulesBody, rulesProblem, type RulesChoice } from './HouseRules';
import st from './Steps.module.css';
import { Panel } from '../../components/Panel';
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
  SelectField,
  Segmented,
  TextArea,
  TextField,
} from '../../components/ui';
import { api, query, sendPicture, write } from '../../lib/api';
import { dayLabel, money, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

/**
 * Check in a guest who is here now, or reserve a room for later, one step at a time: the
 * guest (with their ID), the room and nights, the price and money taken now, and at check-in
 * the house rules, signed on the screen, typed, or emailed. Each step is checked before the next.
 */
export function NewStayPanel({
  checkInNow,
  roomId: presetRoom,
  arrival: presetArrival,
  property,
  board,
  onClose,
  onDone,
}: {
  checkInNow: boolean;
  roomId?: string | undefined;
  /** A day picked on the calendar. */
  arrival?: string | undefined;
  property: PropertyView | null;
  board: BoardView;
  onClose: () => void;
  onDone: (stayId: string | null) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const today = board.day;
  const [stayId] = useState(newId);
  const [guestId] = useState(newId);
  const [existing, setExisting] = useState<GuestView | null>(null);
  const [guestSearch, setGuestSearch] = useState('');
  const [matches, setMatches] = useState<GuestView[]>([]);
  const [guest, setGuest] = useState({
    fullName: '',
    phone: '',
    email: '',
    idType: 'national_id' as IdType,
    idNumber: '',
    nationality: '',
  });
  const [arrival, setArrival] = useState(presetArrival && presetArrival > today ? presetArrival : today);
  const [nights, setNights] = useState(1);
  const [roomId, setRoomId] = useState(presetRoom ?? '');
  const [freeIds, setFreeIds] = useState<string[] | null>(null);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [breakfast, setBreakfast] = useState(settings.breakfastIncluded);
  const [source, setSource] = useState<StaySource>(checkInNow ? 'walk_in' : 'phone');
  const [notes, setNotes] = useState('');
  const [rate, setRate] = useState<number | ''>('');
  const depositNeeded = checkInNow && settings.depositRequired;
  const [payNow, setPayNow] = useState(depositNeeded);
  const [payMethod, setPayMethod] = useState<PaymentMethod>(settings.paymentMethods[0] ?? 'cash');
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [idPhoto, setIdPhoto] = useState<File | null>(null);
  const [rulesChoice, setRulesChoice] = useState<RulesChoice>(emptyRules);
  const pad = useRef<SignaturePadHandle>(null);
  const houseRules = checkInNow ? settings.houseRules.trim() : '';
  const steps = checkInNow
    ? ['Guest', 'Room', 'Payment', ...(houseRules ? ['House rules'] : [])]
    : ['Guest', 'Stay', 'Price'];
  const last = step === steps.length - 1;
  const guestEmail = existing ? existing.email : guest.email.trim() || null;
  const mayIdPhoto = me.canSomewhere('frontdesk:guest_id');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const departure = addDays(arrival, nights);
  const rates = useResource<RatesView>(me.propertyId ? `/api/rates${query({ propertyId: me.propertyId })}` : null, {
    cacheKey: `rates:${me.propertyId}`,
  });
  const accounts = useResource<AccountView[]>('/api/accounts', { cacheKey: 'accounts' });
  const plans = (rates.data?.plans ?? []).filter((p) => !p.archivedAt);
  const [planId, setPlanId] = useState('');
  const plan = plans.find((p) => p.id === planId) ?? plans.find((p) => p.isDefault) ?? null;
  useEffect(() => {
    if (plan?.breakfastIncluded) setBreakfast(true);
  }, [plan?.id, plan?.breakfastIncluded]);
  const [accountId, setAccountId] = useState('');
  const liveAccounts = (accounts.data ?? []).filter((a) => !a.archivedAt);
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const planKey = plan?.id ?? null;

  // Rooms free for the chosen nights; with no connection, today's free rooms on the board.
  useEffect(() => {
    let live = true;
    void api
      .get<string[]>(`/api/frontdesk/free-rooms${query({ propertyId: me.propertyId, arrival, departure })}`)
      .then((res) => {
        if (!live) return;
        if (res.ok) setFreeIds(res.data);
        else
          setFreeIds(
            board.rooms.filter((r) => !r.stay && !r.arriving && r.room.status !== 'out_of_order').map((r) => r.room.id),
          );
      });
    return () => {
      live = false;
    };
  }, [arrival, departure, me.propertyId, board.rooms]);

  // The server's price for these nights: seasons, weekends and the rate plan, night by night.
  useEffect(() => {
    if (!roomId) return setQuote(null);
    let live = true;
    void api
      .get<QuoteView>(
        `/api/frontdesk/quote${query({ roomId, arrival, departure, ...(planKey ? { ratePlanId: planKey } : {}) })}`,
      )
      .then((res) => live && setQuote(res.ok ? res.data : null));
    return () => {
      live = false;
    };
  }, [roomId, arrival, departure, planKey]);

  useEffect(() => {
    const term = guestSearch.trim();
    if (term.length < 2) {
      setMatches([]);
      return;
    }
    const t = setTimeout(() => {
      void api
        .get<GuestView[]>(`/api/guests${query({ q: term })}`)
        .then((res) => res.ok && setMatches(res.data.slice(0, 5)));
    }, 250);
    return () => clearTimeout(t);
  }, [guestSearch]);

  const rooms = useMemo(() => property?.rooms.filter((r) => !r.archivedAt) ?? [], [property]);
  const room = rooms.find((r) => r.id === roomId) ?? null;
  const roomType = property?.roomTypes.find((t) => t.id === room?.roomTypeId) ?? null;
  const listRate = roomType?.nightlyRate ?? 0;
  const quoted = quote && quote.nights.length === nights ? quote : null;
  const nightly = rate === '' ? (quoted ? Math.round(quoted.total / nights) : listRate) : rate;
  const total = rate === '' && quoted ? quoted.total : nightly * nights;
  // Until someone types an amount, the payment is the whole stay (check-in) or one night (deposit).
  const payTotal: number | '' = payAmount === '' ? (room ? (checkInNow ? total : nightly) : '') : payAmount;
  const canDiscount = me.can('frontdesk:discount');
  const roomOptions = useMemo(() => {
    const free = new Set(freeIds ?? []);
    return rooms
      .filter((r) => free.has(r.id) || r.id === presetRoom)
      .map((r) => {
        const t = property?.roomTypes.find((x) => x.id === r.roomTypeId);
        return {
          value: r.id,
          label: `${r.number}, ${t?.name ?? ''} (${money(t?.nightlyRate ?? 0, me.currency)})${r.status === 'dirty' ? ', needs cleaning' : ''}`,
        };
      });
  }, [freeIds, rooms, property, presetRoom, me.currency]);

  function build() {
    const body = {
      id: stayId,
      roomId,
      ...(existing
        ? {
            guestId: existing.id,
            ...(guest.idNumber && !existing.idNumber && !existing.idNumberHidden
              ? { guest: { fullName: existing.fullName, idType: guest.idType, idNumber: guest.idNumber } }
              : {}),
          }
        : {
            guest: {
              id: guestId,
              fullName: guest.fullName,
              ...(guest.phone ? { phone: guest.phone } : {}),
              ...(guest.email ? { email: guest.email } : {}),
              ...(guest.idNumber ? { idType: guest.idType, idNumber: guest.idNumber } : {}),
              ...(guest.nationality ? { nationality: guest.nationality } : {}),
            },
          }),
      arrival,
      departure,
      adults,
      children,
      breakfastIncluded: breakfast,
      source,
      checkInNow,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(rate !== '' ? { nightlyRate: rate } : {}),
      ...(plan ? { ratePlanId: plan.id } : {}),
      ...(accountId ? { accountId } : {}),
      ...(payNow && payTotal ? { payment: { id: newId(), method: payMethod, amount: payTotal } } : {}),
      ...(houseRules && !rulesProblem(rulesChoice, guestEmail) ? { rules: rulesBody(rulesChoice) } : {}),
    };
    const local: Record<string, string> = {};
    if (!roomId) local.roomId = 'Choose a room';
    if (!existing && !guest.fullName.trim()) local['guest.fullName'] = "Enter the guest's name";
    if (
      checkInNow &&
      settings.requireGuestId &&
      !(existing?.idNumber || existing?.idNumberHidden || guest.idNumber.trim())
    )
      local['guest.idNumber'] = "Enter the guest's ID number";
    if (payNow && payTotal && payTotal > total) local.payment = `At most ${money(total, me.currency)}`;
    const deposit = Math.ceil((nightly * settings.depositPercent) / 100);
    if (depositNeeded && !accountId && (!payNow || !payTotal || payTotal < deposit))
      local.payment = `Take at least ${money(deposit, me.currency)} as a deposit`;
    if (houseRules && settings.houseRulesRequired) {
      const problem = rulesProblem(rulesChoice, guestEmail);
      if (problem) local.rules = problem;
    }
    const parsed = stayBody.safeParse(body);
    if (!parsed.success) for (const i of parsed.error.issues) local[i.path.join('.')] ??= i.message;
    return { local, parsed };
  }

  /** Which step a field belongs to, so "Next" stops on the step with the problem. */
  const stepOf = (field: string) =>
    field.startsWith('guest') || field === 'guestId'
      ? 0
      : field === 'payment' || field === 'nightlyRate' || field === 'ratePlanId' || field === 'accountId'
        ? 2
        : field.startsWith('rules')
          ? 3
          : 1;

  function next() {
    const { local } = build();
    const here = Object.fromEntries(Object.entries(local).filter(([k]) => stepOf(k) === step));
    setErrors(here);
    if (Object.keys(here).length) return;
    // The guest signs under the name already given; they can still change it.
    if (steps[step + 1] === 'House rules' && !rulesChoice.name.trim())
      setRulesChoice({ ...rulesChoice, name: existing?.fullName ?? guest.fullName.trim() });
    setStep((n) => Math.min(steps.length - 1, n + 1));
  }

  async function submit() {
    setError(null);
    const { local, parsed } = build();
    setErrors(local);
    const first = Object.keys(local).map(stepOf).sort()[0];
    if (first !== undefined) return setStep(Math.min(first, steps.length - 1));
    if (!parsed.success) return;
    setBusy(true);
    const label = `${checkInNow ? 'Check-in' : 'Reservation'}: ${existing?.fullName ?? guest.fullName}, room ${room?.number ?? ''}`;
    const res = await write<StayDetail>('stay.create', label, 'POST', '/api/stays', parsed.data);
    if (!res.ok || res.queued) setBusy(false);
    if (!res.ok) {
      setError(res.error);
      setErrors(res.fields ?? {});
      return;
    }
    if (res.queued) {
      toast(
        idPhoto || (houseRules && rulesChoice.way !== 'typed')
          ? 'Saved on this device. It will be sent when the connection returns. The ID picture, a drawn signature and emails need a connection: add them from the stay later.'
          : 'Saved on this device. It will be sent when the connection returns.',
        'queued',
      );
      onDone(null);
      return;
    }
    // What follows the saved stay: the ID picture, the signature or the rules email. Each says
    // truthfully whether it worked; the stay is saved either way.
    const notes: string[] = [];
    if (idPhoto) {
      const up = await sendPicture(`/api/files/guest-id/${existing?.id ?? guestId}`, await shrinkPicture(idPhoto));
      notes.push(up.ok ? 'ID picture kept.' : `The ID picture was not kept: ${up.error}`);
    }
    if (houseRules && parsed.data.rules) {
      const done = await finishRules(res.data.id, rulesChoice, pad.current);
      if (done.message) notes.push(done.message);
    }
    setBusy(false);
    toast(
      [
        checkInNow
          ? `${res.data.guestName} checked in to room ${res.data.roomNumber}.`
          : `Reservation saved for ${res.data.guestName}.`,
        ...notes,
      ].join(' '),
    );
    onDone(res.data.id);
  }

  return (
    <Panel
      title={checkInNow ? 'Check in a guest' : 'New reservation'}
      subtitle={checkInNow ? `Arriving today, ${dayLabel(today)}` : 'The room is held for these nights'}
      onClose={onClose}
      footer={
        <div className={st.foot}>
          {step > 0 ? <Button onClick={() => setStep(step - 1)}>Back</Button> : <span />}
          {last ? (
            <Button variant="primary" busy={busy} onClick={() => void submit()}>
              {checkInNow ? `Check in${room ? ` to room ${room.number}` : ''}` : 'Save reservation'}
            </Button>
          ) : (
            <Button variant="primary" onClick={next}>
              Next: {steps[step + 1]}
            </Button>
          )}
        </div>
      }
    >
      <ol className={st.steps} aria-label="Steps">
        {steps.map((name, i) => (
          <li key={name} aria-current={i === step ? 'step' : undefined} data-done={i < step || undefined}>
            <button type="button" disabled={i > step} onClick={() => setStep(i)}>
              <span className={st.num}>{i + 1}</span>
              {name}
            </button>
          </li>
        ))}
      </ol>
      {error ? <Banner tone="error">{error}</Banner> : null}

      {step === 0 ? (
        <Section title="Guest">
          {existing ? (
            <Row
              lead={<UserCircle size={32} weight="duotone" color="var(--brand)" />}
              title={existing.fullName}
              sub={[
                existing.phone,
                existing.stays ? `${existing.stays} earlier stay${existing.stays === 1 ? '' : 's'}` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              end={
                <Button size="small" variant="ghost" onClick={() => setExisting(null)}>
                  Change
                </Button>
              }
            />
          ) : (
            <>
              <TextField
                label="Returning guest?"
                placeholder="Search by name or phone"
                value={guestSearch}
                onChange={(e) => setGuestSearch(e.target.value)}
              />
              {matches.length ? (
                <Rows>
                  {matches.map((g) => (
                    <Row
                      key={g.id}
                      title={g.fullName}
                      sub={[g.phone, g.lastStay ? `Last stay ${dayLabel(g.lastStay)}` : null]
                        .filter(Boolean)
                        .join(', ')}
                      onClick={() => {
                        setExisting(g);
                        setMatches([]);
                        setGuestSearch('');
                      }}
                    />
                  ))}
                </Rows>
              ) : null}
              <TextField
                label="Full name"
                value={guest.fullName}
                onChange={(e) => setGuest({ ...guest, fullName: e.target.value })}
                error={errors['guest.fullName']}
              />
              <Grid2>
                <TextField
                  label="Phone"
                  type="tel"
                  value={guest.phone}
                  onChange={(e) => setGuest({ ...guest, phone: e.target.value })}
                  error={errors['guest.phone']}
                />
                <TextField
                  label="Nationality"
                  value={guest.nationality}
                  onChange={(e) => setGuest({ ...guest, nationality: e.target.value })}
                />
              </Grid2>
            </>
          )}
          {!existing || (!existing.idNumber && !existing.idNumberHidden) ? (
            <Grid2>
              <SelectField
                label="ID document"
                value={guest.idType}
                onChange={(e) => setGuest({ ...guest, idType: e.target.value as IdType })}
                options={ID_TYPES.map((t) => ({ value: t, label: ID_TYPE_LABEL[t] }))}
              />
              <TextField
                label={checkInNow && settings.requireGuestId ? 'ID number' : 'ID number (optional)'}
                value={guest.idNumber}
                onChange={(e) => setGuest({ ...guest, idNumber: e.target.value })}
                error={errors['guest.idNumber']}
              />
            </Grid2>
          ) : null}
          {mayIdPhoto && !existing?.idPhoto ? (
            <label className={st.photo}>
              <Camera size={20} aria-hidden />
              <span>{idPhoto ? `ID picture ready: ${idPhoto.name}` : 'Take a picture of the ID (optional)'}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => setIdPhoto(e.target.files?.[0] ?? null)}
              />
            </label>
          ) : null}
          <TextField
            label="Email (optional)"
            type="email"
            value={existing ? (existing.email ?? '') : guest.email}
            disabled={Boolean(existing)}
            onChange={(e) => setGuest({ ...guest, email: e.target.value })}
            error={errors['guest.email']}
          />
        </Section>
      ) : null}

      {step === 1 ? (
        <Section title="Stay">
          <Grid2>
            {checkInNow ? (
              <TextField label="Arriving" value={dayLabel(arrival, true)} readOnly />
            ) : (
              <TextField
                label="Arriving"
                type="date"
                min={today}
                value={arrival}
                onChange={(e) => e.target.value && setArrival(e.target.value)}
                error={errors.arrival}
              />
            )}
            <div>
              <span style={{ fontWeight: 'var(--weight-bold)', fontSize: 'var(--text-sm)' }}>Nights</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginTop: 4 }}>
                <Button iconOnly icon={<Minus size={18} />} onClick={() => setNights((n) => Math.max(1, n - 1))}>
                  One night fewer
                </Button>
                <span
                  className="num"
                  style={{
                    minWidth: 40,
                    textAlign: 'center',
                    fontSize: 'var(--text-lg)',
                    fontWeight: 'var(--weight-bold)',
                  }}
                >
                  {nights}
                </span>
                <Button iconOnly icon={<Plus size={18} />} onClick={() => setNights((n) => Math.min(365, n + 1))}>
                  One night more
                </Button>
              </div>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                Leaving {dayLabel(departure)}
              </span>
            </div>
          </Grid2>
          <SelectField
            label="Room"
            value={roomId}
            onChange={(e) => {
              setRoomId(e.target.value);
              setRate('');
            }}
            options={[
              {
                value: '',
                label:
                  freeIds === null
                    ? 'Finding free rooms'
                    : roomOptions.length
                      ? 'Choose a room'
                      : 'No room is free for these nights',
              },
              ...roomOptions,
            ]}
            error={errors.roomId}
          />
          <Grid2>
            <SelectField
              label="Adults"
              value={String(adults)}
              onChange={(e) => setAdults(Number(e.target.value))}
              options={Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
            />
            <SelectField
              label="Children"
              value={String(children)}
              onChange={(e) => setChildren(Number(e.target.value))}
              options={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: String(i) }))}
            />
          </Grid2>
          <Check
            label="Breakfast included"
            checked={breakfast}
            onChange={setBreakfast}
            hint={
              settings.breakfastIncluded ? 'Included by default in Settings' : 'Not included by default in Settings'
            }
          />
          <SelectField
            label="How they booked"
            value={source}
            onChange={(e) => setSource(e.target.value as StaySource)}
            options={STAY_SOURCES.map((x) => ({ value: x, label: STAY_SOURCE_LABEL[x] }))}
          />
          <TextArea
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Late arrival, extra bed, special requests"
          />
        </Section>
      ) : null}

      {step === 2 ? (
        <Section
          title={checkInNow ? 'Payment' : 'Price'}
          action={room ? <Badge tone="brand">{nightsLabel(nights)}</Badge> : undefined}
        >
          {plans.length > 1 ? (
            <SelectField
              label="Rate plan"
              value={plan?.id ?? ''}
              onChange={(e) => {
                setPlanId(e.target.value);
                setRate('');
              }}
              options={plans.map((p) => ({
                value: p.id,
                label: `${p.name}${p.minNights > 1 ? `, at least ${nightsLabel(p.minNights)}` : ''}${p.breakfastIncluded ? ', with breakfast' : ''}${p.nonRefundable ? ', non-refundable' : ''}`,
              }))}
            />
          ) : null}
          {liveAccounts.length ? (
            <SelectField
              label="Bill goes to"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              options={[
                { value: '', label: 'The guest pays' },
                ...liveAccounts.map((a) => ({ value: a.id, label: `${a.name} (company account)` })),
              ]}
              hint={accountId ? 'At check-out the bill can be sent to this company to pay later.' : undefined}
            />
          ) : null}
          {quote?.problem && rate === '' ? <Banner tone="warn">{quote.problem}</Banner> : null}
          {quoted && rate === '' && new Set(quoted.nights.map((n) => n.amount)).size > 1 ? (
            <Rows>
              {quoted.nights.map((n) => (
                <Row
                  key={n.night}
                  title={dayLabel(n.night)}
                  sub={n.periodName ?? 'Standard price'}
                  end={<span className="num">{money(n.amount, me.currency)}</span>}
                />
              ))}
            </Rows>
          ) : null}
          {canDiscount && room ? (
            <MoneyField
              label="Price a night"
              currency={me.currency}
              value={rate === '' ? nightly : rate}
              onChange={setRate}
              hint={`The price for these nights is ${money(quoted?.total ?? listRate * nights, me.currency)}. Typing a price sets the same price for every night and is recorded with your name.`}
              error={errors.nightlyRate}
            />
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ color: 'var(--text-muted)' }}>
              {room
                ? rate === '' && quoted && new Set(quoted.nights.map((n) => n.amount)).size > 1
                  ? `${nightsLabel(nights)}, prices vary by night`
                  : `${money(nightly, me.currency)} × ${nightsLabel(nights)}`
                : 'Choose a room to see the price'}
            </span>
            <strong className="num" style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-xl)' }}>
              {money(total, me.currency)}
            </strong>
          </div>
          {me.can('money:take_payment') ? (
            <>
              <Check
                label={checkInNow ? 'Take payment now' : 'Take a deposit now'}
                hint={
                  depositNeeded && !accountId
                    ? `A deposit of ${settings.depositPercent}% of the first night is required (Settings).`
                    : undefined
                }
                disabled={depositNeeded && !accountId}
                checked={payNow}
                onChange={(v) => {
                  setPayNow(v);
                  if (v && payAmount === '') setPayAmount(checkInNow ? total : nightly);
                }}
              />
              {payNow ? (
                <>
                  <Segmented
                    label="Payment method"
                    value={payMethod}
                    onChange={setPayMethod}
                    options={settings.paymentMethods.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))}
                  />
                  <MoneyField
                    label="Amount received"
                    currency={me.currency}
                    value={payTotal}
                    onChange={setPayAmount}
                    error={errors.payment}
                  />
                </>
              ) : null}
            </>
          ) : null}
          {daysBetween(today, arrival) < 0 ? <Banner tone="warn">The arrival day is in the past.</Banner> : null}
        </Section>
      ) : null}

      {step === 3 && houseRules ? (
        <Section title="House rules">
          <HouseRulesStep
            rules={houseRules}
            choice={rulesChoice}
            onChange={setRulesChoice}
            guestEmail={guestEmail}
            padRef={pad}
            required={settings.houseRulesRequired}
            error={errors.rules}
          />
        </Section>
      ) : null}
    </Panel>
  );
}
