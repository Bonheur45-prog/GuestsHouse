import {
  BILLING_CYCLE_LABEL,
  BILLING_STATE_LABEL,
  INVOICE_STATUS_LABEL,
  MODULE_LABEL,
  OPTIONAL_MODULES,
  type BillingState,
  type CompanyBillingView,
  type InvoiceStatus,
} from '../../contracts';
import { Badge, Banner, Empty, Section, Spinner } from '../../components/ui';
import t from '../../components/Table.module.css';
import { dayLabel, money } from '../../lib/format';
import { useResource } from '../../lib/useResource';

export const STATE_TONE: Record<BillingState, 'brand' | 'leaf' | 'ochre' | 'danger' | 'neutral'> = {
  trial: 'brand',
  active: 'leaf',
  grace: 'ochre',
  locked: 'danger',
  suspended: 'danger',
};
const INVOICE_TONE: Record<InvoiceStatus, 'ochre' | 'leaf' | 'neutral'> = {
  open: 'ochre',
  paid: 'leaf',
  void: 'neutral',
};

/** What the company pays GuestsHouse: the plan, where it stands, invoices and how to pay. */
export function BillingTab() {
  const res = useResource<CompanyBillingView>('/api/billing');
  const b = res.data;
  if (res.error) return <Banner tone="error">{res.error}</Banner>;
  if (!b) return <Spinner />;
  const m = (n: number) => money(n, b.currency);
  const s = b.status;
  return (
    <>
      {s.state === 'locked' ? (
        <Banner tone="error">
          Your subscription ended on {dayLabel(s.endsOn!)}. Everyone can still see everything, but nothing can be
          changed until it is paid. Pay one of the invoices below, then GuestsHouse switches you back on.
        </Banner>
      ) : s.state === 'grace' ? (
        <Banner tone="warn">
          Payment is due. Everything keeps working until {dayLabel(s.graceEndsOn!)}; after that the app becomes
          read-only until it is paid.
        </Banner>
      ) : s.state === 'trial' && s.daysLeft !== null && s.daysLeft <= 7 ? (
        <Banner tone="info">
          Your free trial ends {s.daysLeft <= 0 ? 'today' : `in ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'}`}.
        </Banner>
      ) : null}

      <Section title="Your plan">
        <div className={t.scroll}>
          <table className={t.table}>
            <tbody>
              <tr>
                <td>Plan</td>
                <td data-align="right" className={t.strong}>
                  {b.plan ? b.plan.name : 'None chosen yet'}
                </td>
              </tr>
              <tr>
                <td>Where you stand</td>
                <td data-align="right">
                  <Badge tone={STATE_TONE[s.state]}>{BILLING_STATE_LABEL[s.state]}</Badge>
                </td>
              </tr>
              {b.plan ? (
                <tr>
                  <td>Price</td>
                  <td data-align="right">
                    {b.cycle === 'yearly' ? `${m(b.plan.yearlyPrice)} a year` : `${m(b.plan.monthlyPrice)} a month`} (
                    {BILLING_CYCLE_LABEL[b.cycle].toLowerCase()})
                  </td>
                </tr>
              ) : null}
              <tr>
                <td>{b.paidUntil ? 'Paid until' : 'Free trial until'}</td>
                <td data-align="right">{s.endsOn ? dayLabel(s.endsOn, true) : '—'}</td>
              </tr>
              <tr>
                <td>Rooms</td>
                <td data-align="right">
                  {b.usage.rooms}
                  {b.plan?.maxRooms ? ` of ${b.plan.maxRooms}` : ''}
                </td>
              </tr>
              <tr>
                <td>Properties</td>
                <td data-align="right">
                  {b.usage.properties}
                  {b.plan?.maxProperties ? ` of ${b.plan.maxProperties}` : ''}
                </td>
              </tr>
              <tr>
                <td>Still to pay</td>
                <td data-align="right" className={b.owed ? t.bad : undefined}>
                  {b.owed ? m(b.owed) : 'Nothing'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="How to pay">
        {b.howToPay ? (
          <p style={{ whiteSpace: 'pre-line' }}>{b.howToPay}</p>
        ) : (
          <p className={t.muted}>GuestsHouse will tell you how to pay with your first invoice.</p>
        )}
        <p className={t.muted}>Put the invoice number as the payment reference. GuestsHouse records it within a day.</p>
      </Section>

      <Section title="Invoices">
        {b.invoices.length ? (
          <div className={t.scroll}>
            <table className={t.table}>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>For</th>
                  <th>Status</th>
                  <th data-align="right">Amount</th>
                  <th data-align="right">Paid</th>
                  <th data-align="right">Due</th>
                </tr>
              </thead>
              <tbody>
                {b.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className={t.strong}>{i.number}</td>
                    <td>{i.description}</td>
                    <td>
                      <Badge tone={INVOICE_TONE[i.status]}>{INVOICE_STATUS_LABEL[i.status]}</Badge>
                    </td>
                    <td data-align="right">{m(i.amount)}</td>
                    <td data-align="right">{m(i.paid)}</td>
                    <td data-align="right">
                      {i.status === 'open' ? dayLabel(i.dueOn) : i.paidOn ? dayLabel(i.paidOn) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No invoices yet">Your first invoice comes a week before the free trial ends.</Empty>
        )}
      </Section>

      <Section title="Plans">
        <div className={t.scroll}>
          <table className={t.table}>
            <thead>
              <tr>
                <th>Plan</th>
                <th data-align="right">A month</th>
                <th data-align="right">A year</th>
                <th data-align="right">Rooms</th>
                <th>Includes</th>
              </tr>
            </thead>
            <tbody>
              {b.plans.map((p) => (
                <tr key={p.id}>
                  <td className={t.strong}>
                    {p.name} {p.id === b.plan?.id ? <Badge tone="brand">Yours</Badge> : null}
                  </td>
                  <td data-align="right">{m(p.monthlyPrice)}</td>
                  <td data-align="right">{m(p.yearlyPrice)}</td>
                  <td data-align="right">{p.maxRooms ?? 'No limit'}</td>
                  <td>
                    {OPTIONAL_MODULES.filter((x) => p.modules.includes(x))
                      .map((x) => MODULE_LABEL[x])
                      .join(', ') || 'Front desk and money'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={t.muted}>To change plan, write to GuestsHouse. The new price starts with the next invoice.</p>
      </Section>
    </>
  );
}
