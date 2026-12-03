import { Navigate } from 'react-router-dom';
import { useState } from 'react';
import { Segmented } from '../../components/ui';
import { useMe } from '../../lib/session';
import { ActivityTab } from './ActivityTab';
import { BillingTab } from './BillingTab';
import { CompanyTab } from './CompanyTab';
import { ModulesTab } from './ModulesTab';

type Tab = 'company' | 'modules' | 'activity' | 'billing';

/** SETTINGS: everything a company sets up for itself, each part for the people allowed to change it. */
export default function SettingsScreen() {
  const me = useMe();
  const tabs: { value: Tab; label: string }[] = [
    ...(me.can('admin:settings', false) ? [{ value: 'company' as Tab, label: 'How we work' }] : []),
    ...(me.can('admin:settings', false) ? [{ value: 'modules' as Tab, label: 'Modules' }] : []),
    ...(me.can('admin:audit', false) ? [{ value: 'activity' as Tab, label: 'Activity' }] : []),
    ...(me.can('admin:billing', false) ? [{ value: 'billing' as Tab, label: 'Plan and billing' }] : []),
  ];
  // An email link can open a tab: /settings?tab=billing
  const asked = new URLSearchParams(window.location.search).get('tab');
  const [tab, setTab] = useState<Tab>(tabs.find((x) => x.value === asked)?.value ?? tabs[0]?.value ?? 'company');
  // Rooms, staff and the menu moved to their own pages; old links still land there.
  if (asked === 'rooms') return <Navigate to="/rooms?tab=rooms" replace />;
  if (asked === 'people') return <Navigate to="/staff" replace />;
  if (asked === 'menu') return <Navigate to="/restaurant" replace />;
  return (
    <div
      style={{
        padding: 'var(--space-6) var(--space-5) var(--space-10)',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        gap: 'var(--space-6)',
        maxWidth: 1100,
      }}
    >
      <header style={{ display: 'grid', gap: 'var(--space-4)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)' }}>Settings</h1>
        {tabs.length > 1 ? <Segmented<Tab> label="Settings" value={tab} onChange={setTab} options={tabs} /> : null}
      </header>
      {tab === 'company' ? <CompanyTab /> : null}
      {tab === 'modules' ? <ModulesTab /> : null}
      {tab === 'activity' ? <ActivityTab /> : null}
      {tab === 'billing' ? <BillingTab /> : null}
    </div>
  );
}
