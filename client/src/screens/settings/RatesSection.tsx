import { newId, type PropertyView, type RatePeriodView, type RatePlanView, type RatesView } from '../../contracts';
import { Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  Grid2,
  MoneyField,
  Row,
  Rows,
  Section,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api, query, type Result } from '../../lib/api';
import { dayLabel, money, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

type Edit =
  | { kind: 'plan'; plan: RatePlanView | null; preset?: Partial<PlanForm> }
  | { kind: 'period'; period: RatePeriodView | null }
  | null;

/**
 * Rate plans (Standard, Non-refundable, Long stay...) and seasons (high season, holidays)
 * for one property. Seasons replace a room type's list price on the nights they cover; a
 * plan then adds or takes off a percentage or an amount.
 */
export function RatesSection({ property }: { property: PropertyView }) {
  const me = useMe();
  const toast = useToast();
  const res = useResource<RatesView>(`/api/rates${query({ propertyId: property.id })}`);
  const [edit, setEdit] = useState<Edit>(null);
  const done = async (call: Promise<Result<RatesView>>, msg: string) => {
    const r = await call;
    if (!r.ok) return r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error;
    res.setData(r.data);
    toast(msg);
    setEdit(null);
    return null;
  };
  const plans = (res.data?.plans ?? []).filter((p) => !p.archivedAt);
  const types = property.roomTypes.filter((t) => !t.archivedAt);
  const periods = [...(res.data?.periods ?? [])].sort((a, b) => a.startDay.localeCompare(b.startDay));

  return (
    <>
      <Section
        title="Rate plans"
        action={
          <Button size="small" icon={<Plus size={16} />} onClick={() => setEdit({ kind: 'plan', plan: null })}>
            Add a rate plan
          </Button>
        }
      >
        {res.error ? <Banner tone="error">{res.error}</Banner> : null}
        {!res.data && !res.error ? <Spinner /> : null}
        {res.data && !plans.length ? (
          <Empty title="No rate plans">Add one, for example Standard or Long stay.</Empty>
        ) : null}
        {res.data && PRESETS.some((x) => !plans.some((p) => p.name === x.form.name)) ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>Start from:</span>
            {PRESETS.filter((x) => !plans.some((p) => p.name === x.form.name)).map((x) => (
              <Button
                key={x.label}
                size="small"
                icon={<Plus size={14} />}
                onClick={() => setEdit({ kind: 'plan', plan: null, preset: x.form })}
              >
                {x.label}
              </Button>
            ))}
          </div>
        ) : null}
        <Rows>
          {plans.map((p) => (
            <Row
              key={p.id}
              title={
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  {p.name}
                  {p.isDefault ? <Badge tone="brand">Used by default</Badge> : null}
                </span>
              }
              sub={[
                adjustmentLabel(p, me.currency),
                p.minNights > 1 ? `at least ${nightsLabel(p.minNights)}` : null,
                p.breakfastIncluded ? 'breakfast included' : null,
                p.nonRefundable ? 'non-refundable' : null,
              ]
                .filter(Boolean)
                .join(', ')}
              onClick={() => setEdit({ kind: 'plan', plan: p })}
            />
          ))}
        </Rows>
      </Section>

      <Section
        title="Seasons and special prices"
        action={
          types.length ? (
            <Button size="small" icon={<Plus size={16} />} onClick={() => setEdit({ kind: 'period', period: null })}>
              Add a season
            </Button>
          ) : undefined
        }
      >
        {res.data && !periods.length ? (
          <p style={{ color: 'var(--text-muted)' }}>
            No seasons yet: every night uses the room type&apos;s price. Add one for high season, holidays or events,
            with its own weekend price if you like.
          </p>
        ) : null}
        <Rows>
          {periods.map((p) => {
            const type = types.find((t) => t.id === p.roomTypeId);
            return (
              <Row
                key={p.id}
                title={`${p.name}, ${type?.name ?? 'removed room type'}`}
                sub={`${dayLabel(p.startDay, true)} to ${dayLabel(p.endDay, true)}${p.minNights ? `, at least ${nightsLabel(p.minNights)}` : ''}`}
                end={
                  <span style={{ display: 'grid', justifyItems: 'end' }}>
                    <span className="num">{money(p.nightlyRate, me.currency)}</span>
                    {p.weekendRate !== null ? (
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        Fri and Sat {money(p.weekendRate, me.currency)}
                      </span>
                    ) : null}
                  </span>
                }
                onClick={() => setEdit({ kind: 'period', period: p })}
              />
            );
          })}
        </Rows>
      </Section>

      {edit?.kind === 'plan' ? (
        <PlanPanel
          property={property}
          plan={edit.plan}
          preset={edit.preset}
          onClose={() => setEdit(null)}
          onSave={(body, archived) =>
            done(
              edit.plan
                ? api.patch<RatesView>(`/api/rates/plans/${edit.plan.id}`, archived ? { archived: true } : body)
                : api.post<RatesView>('/api/rates/plans', { id: newId(), propertyId: property.id, ...body }),
              archived ? 'Rate plan removed' : 'Rate plan saved',
            )
          }
        />
      ) : null}
      {edit?.kind === 'period' ? (
        <PeriodPanel
          property={property}
          period={edit.period}
          onClose={() => setEdit(null)}
          onSave={(body) =>
            done(
              edit.period
                ? api.patch<RatesView>(`/api/rates/periods/${edit.period.id}`, body)
                : api.post<RatesView>('/api/rates/periods', { id: newId(), ...body }),
              'Season saved',
            )
          }
          onDelete={
            edit.period
              ? () => done(api.delete<RatesView>(`/api/rates/periods/${edit.period!.id}`), 'Season removed')
              : undefined
          }
        />
      ) : null}
    </>
  );
}

function adjustmentLabel(p: RatePlanView, currency: string): string {
  if (p.adjustmentKind === 'none' || p.adjustment === 0) return 'Room price as it is';
  const more = p.adjustment > 0;
  const size = p.adjustmentKind === 'percent' ? `${Math.abs(p.adjustment)}%` : money(Math.abs(p.adjustment), currency);
  return `${size} ${more ? 'more' : 'less'} a night`;
}

type PlanForm = {
  name: string;
  description: string;
  breakfastIncluded: boolean;
  adjustmentKind: 'none' | 'percent' | 'fixed';
  direction: 'less' | 'more';
  size: number | '';
  minNights: number;
  isDefault: boolean;
  nonRefundable: boolean;
};

/** Plans most guesthouses offer, ready to adjust and save. Nothing is saved until "Save". */
const PRESETS: { label: string; form: Partial<PlanForm> }[] = [
  {
    label: 'Long stay',
    form: {
      name: 'Long stay',
      description: '7 nights or more, 15% less',
      adjustmentKind: 'percent',
      direction: 'less',
      size: 15,
      minNights: 7,
    },
  },
  {
    label: 'Non-refundable',
    form: {
      name: 'Non-refundable',
      description: 'Paid in full, 10% less, nothing given back on cancellation',
      adjustmentKind: 'percent',
      direction: 'less',
      size: 10,
      nonRefundable: true,
    },
  },
  {
    label: 'Bed and breakfast',
    form: { name: 'Bed and breakfast', description: 'Breakfast included', breakfastIncluded: true },
  },
];

function PlanPanel({
  property,
  plan,
  preset,
  onClose,
  onSave,
}: {
  property: PropertyView;
  plan: RatePlanView | null;
  preset?: Partial<PlanForm> | undefined;
  onClose: () => void;
  onSave: (body: Record<string, unknown>, archived?: boolean) => Promise<string | null>;
}) {
  const me = useMe();
  const [f, setF] = useState<PlanForm>({
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    breakfastIncluded: plan?.breakfastIncluded ?? false,
    adjustmentKind: plan?.adjustmentKind ?? 'none',
    direction: (plan?.adjustment ?? 0) > 0 ? 'more' : 'less',
    size: plan ? Math.abs(plan.adjustment) : '',
    minNights: plan?.minNights ?? 1,
    isDefault: plan?.isDefault ?? false,
    nonRefundable: plan?.nonRefundable ?? false,
    ...(plan ? {} : preset),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const size = f.size === '' ? 0 : f.size;
  const signed = f.adjustmentKind === 'none' ? 0 : f.direction === 'less' ? -size : size;
  const sample = property.roomTypes.find((t) => !t.archivedAt);
  const sampleRate = sample
    ? Math.max(
        0,
        f.adjustmentKind === 'percent'
          ? sample.nightlyRate + Math.round((sample.nightlyRate * signed) / 100)
          : sample.nightlyRate + signed,
      )
    : 0;
  const save = async (archived?: boolean) => {
    if (!archived && f.adjustmentKind === 'percent' && f.direction === 'less' && size > 100)
      return setError('A plan can take off at most 100%.');
    setBusy(true);
    const e = await onSave(
      {
        name: f.name.trim(),
        description: f.description.trim() || undefined,
        breakfastIncluded: f.breakfastIncluded,
        adjustmentKind: f.adjustmentKind,
        adjustment: signed,
        minNights: f.minNights,
        nonRefundable: f.nonRefundable,
        ...(f.isDefault ? { isDefault: true } : {}),
      },
      archived,
    );
    setBusy(false);
    setError(e);
  };
  return (
    <Panel
      title={plan ? plan.name : 'Add a rate plan'}
      onClose={onClose}
      footer={
        <>
          {plan && !plan.isDefault ? (
            <Button variant="danger" onClick={() => void save(true)}>
              Remove
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Name"
        placeholder="Long stay"
        value={f.name}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <TextField
        label="Description (optional)"
        placeholder="7 nights or more, 15% less"
        value={f.description}
        onChange={(e) => setF({ ...f, description: e.target.value })}
      />
      <Segmented
        label="Price"
        value={f.adjustmentKind}
        onChange={(v) => setF({ ...f, adjustmentKind: v })}
        options={[
          { value: 'none', label: 'Room price' },
          { value: 'percent', label: 'Percentage' },
          { value: 'fixed', label: 'Amount' },
        ]}
      />
      {f.adjustmentKind !== 'none' ? (
        <Grid2>
          <SelectField
            label="Than the room price"
            value={f.direction}
            onChange={(e) => setF({ ...f, direction: e.target.value as 'less' | 'more' })}
            options={[
              { value: 'less', label: 'Cheaper' },
              { value: 'more', label: 'More expensive' },
            ]}
          />
          {f.adjustmentKind === 'percent' ? (
            <TextField
              label="Percentage"
              type="number"
              inputMode="numeric"
              min={0}
              max={f.direction === 'less' ? 100 : 500}
              value={f.size}
              onChange={(e) =>
                setF({ ...f, size: e.target.value === '' ? '' : Math.max(0, Math.round(Number(e.target.value))) })
              }
            />
          ) : (
            <MoneyField
              label="Amount a night"
              currency={me.currency}
              value={f.size}
              onChange={(v) => setF({ ...f, size: v })}
            />
          )}
        </Grid2>
      ) : null}
      {sample ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          A {sample.name} at {money(sample.nightlyRate, me.currency)} becomes {money(sampleRate, me.currency)} a night
          on this plan.
        </p>
      ) : null}
      <SelectField
        label="Shortest stay"
        value={String(f.minNights)}
        onChange={(e) => setF({ ...f, minNights: Number(e.target.value) })}
        options={[1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 28, 30].map((n) => ({
          value: String(n),
          label: n === 1 ? 'Any stay' : `At least ${nightsLabel(n)}`,
        }))}
      />
      <Check
        label="Breakfast included"
        checked={f.breakfastIncluded}
        onChange={(v) => setF({ ...f, breakfastIncluded: v })}
      />
      <Check
        label="Non-refundable"
        hint="The guest pays in advance for a lower price. A cancellation gives nothing back."
        checked={f.nonRefundable}
        onChange={(v) => setF({ ...f, nonRefundable: v })}
      />
      {!plan?.isDefault ? (
        <Check
          label="Use this plan by default"
          hint="New stays start on this plan. Reception can choose another."
          checked={f.isDefault}
          onChange={(v) => setF({ ...f, isDefault: v })}
        />
      ) : (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          This is the default plan. Make another plan the default before removing this one.
        </p>
      )}
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
        Stays already booked keep their prices. The change is recorded with your name.
      </p>
    </Panel>
  );
}

function PeriodPanel({
  property,
  period,
  onClose,
  onSave,
  onDelete,
}: {
  property: PropertyView;
  period: RatePeriodView | null;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => Promise<string | null>;
  onDelete?: (() => Promise<string | null>) | undefined;
}) {
  const me = useMe();
  const types = property.roomTypes.filter((t) => !t.archivedAt);
  const [f, setF] = useState({
    roomTypeId: period?.roomTypeId ?? types[0]?.id ?? '',
    name: period?.name ?? '',
    startDay: period?.startDay ?? '',
    endDay: period?.endDay ?? '',
    nightlyRate: (period?.nightlyRate ?? '') as number | '',
    weekendRate: (period?.weekendRate ?? '') as number | '',
    minNights: period?.minNights ?? 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const type = types.find((t) => t.id === f.roomTypeId);
  const save = async () => {
    if (!f.startDay || !f.endDay) return setError('Choose the first and the last night.');
    if (f.nightlyRate === '') return setError('Enter the price a night.');
    setBusy(true);
    const e = await onSave({
      roomTypeId: f.roomTypeId,
      name: f.name.trim(),
      startDay: f.startDay,
      endDay: f.endDay,
      nightlyRate: f.nightlyRate,
      ...(f.weekendRate !== '' ? { weekendRate: f.weekendRate } : {}),
      ...(f.minNights ? { minNights: f.minNights } : {}),
    });
    setBusy(false);
    setError(e);
  };
  return (
    <Panel
      title={period ? period.name : 'Add a season'}
      subtitle="A price for a room type on certain nights"
      onClose={onClose}
      footer={
        <>
          {onDelete ? (
            <Button
              variant="danger"
              onClick={async () => {
                setError(await onDelete());
              }}
            >
              Remove
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Name"
        placeholder="High season"
        value={f.name}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <SelectField
        label="Room type"
        value={f.roomTypeId}
        onChange={(e) => setF({ ...f, roomTypeId: e.target.value })}
        options={types.map((t) => ({ value: t.id, label: `${t.name} (usually ${money(t.nightlyRate, me.currency)})` }))}
      />
      <Grid2>
        <TextField
          label="First night"
          type="date"
          value={f.startDay}
          onChange={(e) => setF({ ...f, startDay: e.target.value })}
        />
        <TextField
          label="Last night"
          type="date"
          min={f.startDay || undefined}
          value={f.endDay}
          onChange={(e) => setF({ ...f, endDay: e.target.value })}
        />
      </Grid2>
      <Grid2>
        <MoneyField
          label="Price a night"
          currency={me.currency}
          value={f.nightlyRate}
          onChange={(v) => setF({ ...f, nightlyRate: v })}
        />
        <MoneyField
          label="Friday and Saturday (optional)"
          currency={me.currency}
          value={f.weekendRate}
          onChange={(v) => setF({ ...f, weekendRate: v })}
        />
      </Grid2>
      <SelectField
        label="Shortest stay arriving in this season"
        value={String(f.minNights)}
        onChange={(e) => setF({ ...f, minNights: Number(e.target.value) })}
        options={[0, 2, 3, 4, 5, 7, 14].map((n) => ({
          value: String(n),
          label: n ? `At least ${nightsLabel(n)}` : 'As the rate plan says',
        }))}
      />
      {type && f.nightlyRate !== '' ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          {type.name} rooms cost {money(f.nightlyRate, me.currency)} instead of {money(type.nightlyRate, me.currency)}{' '}
          on these nights. When two seasons cover the same night, the shorter one wins.
        </p>
      ) : null}
    </Panel>
  );
}
