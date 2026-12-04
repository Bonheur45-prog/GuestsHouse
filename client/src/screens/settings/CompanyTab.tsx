import { DevicesSection } from './DevicesSection';
import { MomoSection } from './MomoSection';
import { BrandSection, SupportSection } from './BrandSupport';
import {
  CANCELLATION_CHARGE_LABEL,
  CANCELLATION_CHARGES,
  PAYMENT_METHOD_LABEL,
  PAYMENT_METHODS,
  type PaymentMethod,
  type Settings,
} from '../../contracts';
import { useEffect, useState } from 'react';
import { useToast } from '../../components/Toast';
import {
  Banner,
  Button,
  Check,
  Grid2,
  MoneyField,
  Section,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useMe } from '../../lib/session';
import st from './Settings.module.css';
import { useResource } from '../../lib/useResource';

interface SettingsView {
  name: string;
  currency: string;
  timezone: string;
  settings: Settings;
  activeModules: string[];
}

/** How this company works: stays, meals, money, devices and receipts. Saved only when the server says so. */
export function CompanyTab() {
  const me = useMe();
  const toast = useToast();
  const res = useResource<SettingsView>('/api/settings');
  // A link such as /settings#set-momo (from the setup list) goes to that part once it is on screen.
  const ready = Boolean(res.data);
  useEffect(() => {
    if (!ready || !location.hash.startsWith('#set-')) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [ready]);
  const [name, setName] = useState('');
  const [form, setForm] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (res.data) {
      setForm(res.data.settings);
      setName(res.data.name);
    }
  }, [res.data]);
  if (!form || !res.data) return res.error ? <Banner tone="error">{res.error}</Banner> : <Spinner />;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm({ ...form, [k]: v });
  const tax = res.data.activeModules.includes('tax');
  const err = (k: string) => errors[`settings.${k}`];
  const original = res.data.settings;
  const changed = (Object.keys(form) as (keyof Settings)[]).filter(
    (k) => JSON.stringify(form[k]) !== JSON.stringify(original[k]),
  );
  const dirty = changed.length > 0 || name !== res.data.name;

  async function save() {
    setBusy(true);
    setError(null);
    const patch = Object.fromEntries(
      changed
        .filter((k) => tax || !['vatRatePercent', 'pricesIncludeVat', 'taxNumber'].includes(k))
        .map((k) => [k, form![k]]),
    );
    const r = await api.patch<SettingsView>('/api/settings', {
      ...(name !== res.data!.name ? { name } : {}),
      settings: patch,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      setErrors(r.fields ?? {});
      return;
    }
    setErrors({});
    res.setData(r.data);
    toast('Settings saved');
    void me.reload();
  }

  return (
    <div style={{ display: 'grid', gap: 'var(--space-8)', maxWidth: 720 }}>
      <nav aria-label="On this page" className={st.jump}>
        {[
          ['business', 'Business'],
          ['brand', 'Brand'],
          ['stays', 'Stays and house rules'],
          ['meals', 'Meals'],
          ['money', 'Money'],
          ['momo', 'MTN MoMo'],
          ['bills', 'Bills'],
          ['devices', 'Devices'],
        ].map(([id, label]) => (
          <a key={id} href={`#set-${id}`}>
            {label}
          </a>
        ))}
      </nav>
      <Section title="Business" id="set-business">
        <TextField
          label="Business name"
          hint="Shown on bills and receipts"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Money in {res.data.currency}, times in {res.data.timezone.replace('_', ' ')}.
        </p>
      </Section>

      <BrandSection color={form.brandColor} onColor={(c) => set('brandColor', c)} />

      <Section title="Stays" id="set-stays">
        <Grid2>
          <TextField
            label="Check-in from"
            type="time"
            value={form.checkInTime}
            onChange={(e) => set('checkInTime', e.target.value)}
            error={err('checkInTime')}
          />
          <TextField
            label="Check-out by"
            type="time"
            value={form.checkOutTime}
            onChange={(e) => set('checkOutTime', e.target.value)}
            error={err('checkOutTime')}
          />
        </Grid2>
        <Grid2>
          <MoneyField
            label="Late check-out fee"
            currency={me.currency}
            value={form.lateCheckoutFee}
            onChange={(v) => set('lateCheckoutFee', v === '' ? 0 : v)}
            hint="0 means no fee"
          />
          <SelectField
            label="Fee starts after"
            value={String(form.lateCheckoutGraceMinutes)}
            onChange={(e) => set('lateCheckoutGraceMinutes', Number(e.target.value))}
            options={[0, 30, 60, 120, 180].map((m) => ({
              value: String(m),
              label: m === 0 ? 'Check-out time' : `${m} minutes more`,
            }))}
          />
        </Grid2>
        <Check
          label="Email guests a booking confirmation"
          checked={form.guestEmails}
          onChange={(v) => set('guestEmails', v)}
          hint="Sent when a reservation is made, if the guest gave an email address."
        />
        <Check
          label="Ask for an ID document at check-in"
          checked={form.requireGuestId}
          onChange={(v) => set('requireGuestId', v)}
        />
        <Check
          label="Ask for a deposit before check-in"
          checked={form.depositRequired}
          onChange={(v) => set('depositRequired', v)}
          hint="Reception is reminded to take part of the first night before giving the key."
        />
        {form.depositRequired ? (
          <SelectField
            label="Deposit"
            value={String(form.depositPercent)}
            onChange={(e) => set('depositPercent', Number(e.target.value))}
            options={[25, 50, 100].map((p) => ({ value: String(p), label: `${p}% of the first night` }))}
          />
        ) : null}
        <Grid2>
          <SelectField
            label="Free cancellation"
            value={String(form.freeCancellationHours)}
            onChange={(e) => set('freeCancellationHours', Number(e.target.value))}
            options={[0, 6, 12, 24, 48, 72, 168].map((h) => ({
              value: String(h),
              label: h === 0 ? 'Never free' : h === 168 ? 'Up to a week before' : `Up to ${h} hours before`,
            }))}
            hint="Before check-in time on the arrival day"
          />
          <SelectField
            label="A later cancellation costs"
            value={form.cancellationCharge}
            onChange={(e) => set('cancellationCharge', e.target.value as Settings['cancellationCharge'])}
            options={CANCELLATION_CHARGES.map((c) => ({ value: c, label: CANCELLATION_CHARGE_LABEL[c] }))}
          />
        </Grid2>
        <SelectField
          label="A guest who never comes (no-show) pays"
          value={form.noShowCharge}
          onChange={(e) => set('noShowCharge', e.target.value as Settings['noShowCharge'])}
          options={CANCELLATION_CHARGES.map((c) => ({ value: c, label: CANCELLATION_CHARGE_LABEL[c] }))}
          hint="A non-refundable rate always costs the whole stay."
        />
        <TextArea
          label="House rules"
          hint="Shown to the guest at check-in. They sign on the screen, type their name, or get a copy by email."
          placeholder={'No smoking in the rooms.\nQuiet after 22:00.\nVisitors leave the rooms by 21:00.'}
          rows={5}
          maxLength={4000}
          value={form.houseRules}
          onChange={(e) => set('houseRules', e.target.value)}
        />
        {form.houseRules.trim() ? (
          <Check
            label="The guest must accept the house rules before getting the key"
            checked={form.houseRulesRequired}
            onChange={(v) => set('houseRulesRequired', v)}
          />
        ) : null}
      </Section>

      <Section title="Meals" id="set-meals">
        <Check
          label="Room price includes breakfast"
          checked={form.breakfastIncluded}
          onChange={(v) => set('breakfastIncluded', v)}
          hint="Reception can still change it for one stay."
        />
        <Check
          label="Guests may order meals to their room"
          checked={form.mealsInRooms}
          onChange={(v) => set('mealsInRooms', v)}
        />
        {form.mealsInRooms ? (
          <Grid2>
            <SelectField
              label="Room service fee"
              value={form.roomServiceFeeKind}
              onChange={(e) => set('roomServiceFeeKind', e.target.value as Settings['roomServiceFeeKind'])}
              options={[
                { value: 'none', label: 'No fee' },
                { value: 'fixed', label: 'A fixed amount' },
                { value: 'percent', label: 'A percent of the order' },
              ]}
            />
            {form.roomServiceFeeKind === 'fixed' ? (
              <MoneyField
                label="Fee"
                currency={me.currency}
                value={form.roomServiceFee}
                onChange={(v) => set('roomServiceFee', v === '' ? 0 : v)}
              />
            ) : null}
            {form.roomServiceFeeKind === 'percent' ? (
              <TextField
                label="Percent"
                type="number"
                min={0}
                max={100}
                value={form.roomServiceFee}
                onChange={(e) => set('roomServiceFee', Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
              />
            ) : null}
          </Grid2>
        ) : null}
        <Check
          label="Meals may be put on the room bill"
          checked={form.chargeMealsToRoom}
          onChange={(v) => set('chargeMealsToRoom', v)}
          hint="Otherwise every order is paid when it is served."
        />
      </Section>

      <Section title="Money" id="set-money">
        <div>
          <span style={{ fontWeight: 'var(--weight-bold)', fontSize: 'var(--text-sm)' }}>Payments you accept</span>
          {PAYMENT_METHODS.map((m) => (
            <Check
              key={m}
              label={PAYMENT_METHOD_LABEL[m]}
              checked={form.paymentMethods.includes(m)}
              onChange={(v) =>
                set(
                  'paymentMethods',
                  v ? [...form.paymentMethods, m] : (form.paymentMethods.filter((x) => x !== m) as PaymentMethod[]),
                )
              }
            />
          ))}
          {err('paymentMethods') ? <Banner tone="error">Keep at least one way to pay.</Banner> : null}
        </div>
        <Check
          label="Each cashier opens and closes a cash shift"
          checked={form.cashShifts}
          onChange={(v) => set('cashShifts', v)}
          hint="The cash they take is counted when they hand over. Recommended when you are not there."
        />
        {form.cashShifts ? (
          <MoneyField
            label="Flag a cash difference bigger than"
            currency={me.currency}
            value={form.cashDifferenceAlert}
            onChange={(v) => set('cashDifferenceAlert', v === '' ? 0 : v)}
          />
        ) : null}
      </Section>

      <Section title="Working with no connection" id="set-offline">
        <SelectField
          label="A device may work offline for"
          value={String(form.offlineMaxHours)}
          onChange={(e) => set('offlineMaxHours', Number(e.target.value))}
          options={[12, 24, 48, 72, 120, 168].map((h) => ({
            value: String(h),
            label: h < 48 ? `${h} hours` : `${h / 24} days`,
          }))}
          hint="After that it must connect once, so someone whose account was stopped can not keep using an old phone."
        />
      </Section>

      <Section title="Bills and receipts" id="set-bills">
        <TextArea
          label="Top of the bill"
          placeholder="Address, phone, email"
          value={form.receiptHeader}
          onChange={(e) => set('receiptHeader', e.target.value)}
        />
        <TextArea
          label="Bottom of the bill"
          value={form.receiptFooter}
          onChange={(e) => set('receiptFooter', e.target.value)}
        />
      </Section>

      {tax ? (
        <Section title="VAT" id="set-vat">
          <Grid2>
            <TextField
              label="VAT rate (%)"
              type="number"
              min={0}
              max={50}
              value={form.vatRatePercent}
              onChange={(e) => set('vatRatePercent', Number(e.target.value) || 0)}
              disabled={!me.can('tax:settings', false)}
            />
            <TextField
              label="Tax number (TIN)"
              value={form.taxNumber}
              onChange={(e) => set('taxNumber', e.target.value)}
              disabled={!me.can('tax:settings', false)}
            />
          </Grid2>
          <Check
            label="Prices include VAT"
            checked={form.pricesIncludeVat}
            onChange={(v) => set('pricesIncludeVat', v)}
            disabled={!me.can('tax:settings', false)}
            hint="Usual in Rwanda: the price on the menu is what the guest pays."
          />
          {/* TODO: official EBM receipts need certification and the RRA integration. */}
          <Banner tone="warn">
            Bills show VAT, but they are not official EBM receipts. Keep using your EBM device for those until the RRA
            connection is added.
          </Banner>
        </Section>
      ) : null}

      {error ? <Banner tone="error">{error}</Banner> : null}
      {dirty ? (
        <div
          role="region"
          aria-label="Unsaved changes"
          style={{
            position: 'sticky',
            bottom: 'calc(var(--space-4) + env(safe-area-inset-bottom))',
            display: 'flex',
            gap: 'var(--space-3)',
            alignItems: 'center',
            justifyContent: 'flex-end',
            padding: 'var(--space-3) var(--space-4)',
            background: 'var(--ink)',
            color: 'var(--on-ink)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-panel)',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ flex: 1, fontWeight: 'var(--weight-bold)' }}>You have changes that are not saved.</span>
          {dirty ? (
            <Button
              onClick={() => {
                setForm(res.data!.settings);
                setName(res.data!.name);
              }}
            >
              Undo changes
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} disabled={!dirty || me.offline} onClick={() => void save()}>
            {`Save ${changed.length + (name !== res.data.name ? 1 : 0)} change${changed.length + (name !== res.data.name ? 1 : 0) === 1 ? '' : 's'}`}
          </Button>
        </div>
      ) : null}
      {me.can('admin:settings', false) && !me.offline ? <MomoSection /> : null}
      {me.can('admin:settings', false) && !me.offline ? <DevicesSection /> : null}
      {me.can('admin:settings', false) && !me.view.support ? <SupportSection /> : null}
    </div>
  );
}
