import { BILLING_STATE_LABEL, type PlanView, type PlatformCompanyView } from '../../contracts';
import { SignOut } from '@phosphor-icons/react';
import { useState } from 'react';
import { Mark } from '../../components/AppShell';
import t from '../../components/Table.module.css';
import { Badge, Banner, Empty, Segmented, Spinner } from '../../components/ui';
import { ago, dayLabel, money } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { STATE_TONE } from '../settings/BillingTab';
import { CompanyPanel } from './CompanyPanel';
import { ActivityTab, AnnouncementsTab, InvoicesTab, PlansTab, SettingsTab } from './PlatformTabs';
import s from './Platform.module.css';

type Tab = 'companies' | 'invoices' | 'plans' | 'announcements' | 'activity' | 'settings';

/**
 * GuestsHouse's own screen: companies, what they pay, plans, announcements and the platform's
 * activity. It never shows a company's guests or money; support access is the only way in,
 * read-only and with the owner's leave.
 */
export default function PlatformScreen() {
  const session = useSession();
  const list = useResource<PlatformCompanyView[]>('/api/platform/companies');
  const plans = useResource<PlanView[]>('/api/platform/plans');
  const [tab, setTab] = useState<Tab>('companies');
  const [open, setOpen] = useState<string | null>(null);
  const companies = list.data ?? [];
  const company = companies.find((c) => c.id === open);
  const paying = companies.filter((c) => c.billing.state === 'active' || c.billing.state === 'grace');
  const monthly = paying.reduce((n, c) => {
    const p = plans.data?.find((x) => x.id === c.planId);
    return n + (p ? (c.cycle === 'yearly' ? Math.round(p.yearlyPrice / 12) : p.monthlyPrice) : 0);
  }, 0);
  const owed = companies.reduce((n, c) => n + c.owed, 0);
  const currency = plans.data?.[0]?.currency ?? 'RWF';

  return (
    <div className={s.page}>
      <header className={s.band}>
        <Mark className="" />
        <strong>GuestsHouse platform</strong>
        <button type="button" className={s.bandButton} onClick={() => void session.logout(true)}>
          <SignOut size={18} /> Log out
        </button>
      </header>
      <main className={s.main}>
        <section className={s.figures} aria-label="The platform at a glance">
          <div>
            <span>Companies</span>
            <strong>{companies.length}</strong>
          </div>
          <div>
            <span>Paying</span>
            <strong>{paying.length}</strong>
          </div>
          <div>
            <span>In free trial</span>
            <strong>{companies.filter((c) => c.billing.state === 'trial').length}</strong>
          </div>
          <div>
            <span>Income a month</span>
            <strong>{money(monthly, currency)}</strong>
          </div>
          <div>
            <span>Invoices to be paid</span>
            <strong>{money(owed, currency)}</strong>
          </div>
        </section>
        <Segmented<Tab>
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'companies', label: 'Companies' },
            { value: 'invoices', label: 'Invoices' },
            { value: 'plans', label: 'Plans' },
            { value: 'announcements', label: 'Announcements' },
            { value: 'activity', label: 'Activity' },
            { value: 'settings', label: 'Settings' },
          ]}
        />
        {list.error ? <Banner tone="error">{list.error}</Banner> : null}
        {tab === 'companies' ? (
          !list.data ? (
            <Spinner />
          ) : !companies.length ? (
            <Empty title="No companies yet">They appear here when an owner signs up.</Empty>
          ) : (
            <div className={t.scroll}>
              <table className={t.table}>
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Plan</th>
                    <th>Where it stands</th>
                    <th data-align="right">Rooms</th>
                    <th data-align="right">Stays, 30 days</th>
                    <th data-align="right">To pay</th>
                    <th data-align="right">Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {companies.map((c) => (
                    <tr key={c.id} data-click onClick={() => setOpen(c.id)}>
                      <td>
                        <div className={t.strong}>{c.name}</div>
                        <div className={t.muted}>{c.ownerEmail ?? 'No owner'}</div>
                      </td>
                      <td>{c.planName ?? <span className={t.muted}>None</span>}</td>
                      <td>
                        <Badge tone={STATE_TONE[c.billing.state]}>{BILLING_STATE_LABEL[c.billing.state]}</Badge>
                        {c.billing.endsOn ? (
                          <div className={t.muted}>
                            {c.paidUntil ? 'to' : 'trial to'} {dayLabel(c.billing.endsOn)}
                          </div>
                        ) : null}
                      </td>
                      <td data-align="right">{c.rooms}</td>
                      <td data-align="right">{c.staysLast30}</td>
                      <td data-align="right" className={c.owed ? t.bad : undefined}>
                        {c.owed ? money(c.owed, currency) : '—'}
                      </td>
                      <td data-align="right">{c.lastActivityAt ? ago(c.lastActivityAt) : 'Never'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
        {tab === 'invoices' ? <InvoicesTab /> : null}
        {tab === 'plans' ? <PlansTab plans={plans} /> : null}
        {tab === 'announcements' ? <AnnouncementsTab /> : null}
        {tab === 'activity' ? <ActivityTab /> : null}
        {tab === 'settings' ? <SettingsTab /> : null}
      </main>
      {company ? (
        <CompanyPanel
          company={company}
          plans={plans.data ?? []}
          onClose={() => setOpen(null)}
          onCompanies={(l) => list.setData(l)}
        />
      ) : null}
    </div>
  );
}
