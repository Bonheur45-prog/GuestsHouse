import { addDays, type PropertyView, type QuoteView, type RatesView } from '../../contracts';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Skeleton } from '../../components/Page';
import { Banner, Button, SelectField } from '../../components/ui';
import { api, query } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './PriceGrid.module.css';

const DAYS = 14;

/**
 * What each room type costs on each night, as the server works it out: list price, seasons,
 * weekend prices and the chosen rate plan. A price other than the list price is marked.
 */
export function PriceGrid({ property, today }: { property: PropertyView; today: string }) {
  const me = useMe();
  const [from, setFrom] = useState(today);
  const rates = useResource<RatesView>(`/api/rates${query({ propertyId: property.id })}`);
  const plans = (rates.data?.plans ?? []).filter((p) => !p.archivedAt);
  const [planId, setPlanId] = useState('');
  const plan = plans.find((p) => p.id === planId) ?? plans.find((p) => p.isDefault) ?? null;
  const types = property.roomTypes.filter((t) => !t.archivedAt);
  const [quotes, setQuotes] = useState<Record<string, QuoteView> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const planKey = plan?.id ?? '';
  const typeKey = types.map((t) => t.id).join(',');

  useEffect(() => {
    let live = true;
    setQuotes(null);
    setError(null);
    // One question per room type: the prices of the 14 nights, side by side.
    void Promise.all(
      typeKey
        .split(',')
        .filter(Boolean)
        .map((roomTypeId) =>
          api.get<QuoteView>(
            `/api/frontdesk/quote${query({ roomTypeId, arrival: from, departure: addDays(from, DAYS), ratePlanId: planKey || undefined })}`,
          ),
        ),
    ).then((all) => {
      if (!live) return;
      const out: Record<string, QuoteView> = {};
      for (const r of all) {
        if (!r.ok) return setError(r.error);
        out[r.data.roomTypeId] = r.data;
      }
      setQuotes(out);
    });
    return () => {
      live = false;
    };
  }, [from, planKey, typeKey]);

  if (!types.length) return null;
  return (
    <div className={s.wrap}>
      <div className={s.controls}>
        <Button iconOnly icon={<CaretLeft size={18} />} onClick={() => setFrom(addDays(from, -DAYS))}>
          Earlier
        </Button>
        <Button size="small" onClick={() => setFrom(today)}>
          Today
        </Button>
        <Button iconOnly icon={<CaretRight size={18} />} onClick={() => setFrom(addDays(from, DAYS))}>
          Later
        </Button>
        <span className={s.range}>
          {dayLabel(from)} to {dayLabel(addDays(from, DAYS - 1))}
        </span>
        {plans.length > 1 ? (
          <div className={s.plan}>
            <SelectField
              label="Rate plan"
              value={plan?.id ?? ''}
              onChange={(e) => setPlanId(e.target.value)}
              options={plans.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
        ) : null}
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {!quotes && !error ? <Skeleton lines={types.length + 1} height={36} /> : null}
      {quotes ? (
        <div className={s.scroll}>
          <table className={s.table} aria-label="Price a night">
            <thead>
              <tr>
                <th scope="col">Room type</th>
                {days.map((d) => {
                  const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
                  return (
                    <th key={d} scope="col" className={wd === 5 || wd === 6 ? s.weekend : undefined}>
                      <span>{dayLabel(d).split(' ')[0]}</span>
                      <strong>{Number(d.slice(8))}</strong>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {types.map((t) => {
                const q = quotes[t.id];
                return (
                  <tr key={t.id}>
                    <th scope="row">
                      {t.name}
                      <span className={s.list}>List {money(t.nightlyRate, me.currency)}</span>
                    </th>
                    {days.map((d) => {
                      const n = q?.nights.find((x) => x.night === d);
                      const other = n && n.amount !== t.nightlyRate;
                      return (
                        <td
                          key={d}
                          className={other ? s.other : undefined}
                          title={n?.periodName ? `${n.periodName}: ${money(n.amount, me.currency)}` : undefined}
                        >
                          {n ? money(n.amount, me.currency).replace(/^[A-Z]{3}\s?/, '') : '—'}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className={s.note}>
        Prices in {me.currency}, before any discount given at the desk. Marked nights differ from the list price: a
        season, a weekend price or the rate plan.
      </p>
    </div>
  );
}
