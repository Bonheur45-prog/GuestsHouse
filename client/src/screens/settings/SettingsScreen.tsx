import { useState } from 'react';
import { Segmented } from '../../components/ui';
import { useMe } from '../../lib/session';
import { ActivityTab } from './ActivityTab';
import { CompanyTab } from './CompanyTab';
import { ModulesTab } from './ModulesTab';
import { PeopleTab } from './PeopleTab';
import { RoomsTab } from './RoomsTab';
import { MenuEditor } from '../restaurant/MenuEditor';
import { useResource } from '../../lib/useResource';
import type { MenuView } from '@gh/contracts';

type Tab = 'company' | 'rooms' | 'modules' | 'people' | 'menu' | 'activity';

/** SETTINGS: everything a company sets up for itself, each part for the people allowed to change it. */
export default function SettingsScreen() {
  const me = useMe();
  const tabs: { value: Tab; label: string }[] = [
    ...(me.can('admin:settings', false) ? [{ value: 'company' as Tab, label: 'How we work' }] : []),
    ...(me.canSomewhere('admin:properties') ? [{ value: 'rooms' as Tab, label: 'Properties and rooms' }] : []),
    ...(me.can('admin:settings', false) ? [{ value: 'modules' as Tab, label: 'Modules' }] : []),
    ...(me.can('admin:people', false) ? [{ value: 'people' as Tab, label: 'People and roles' }] : []),
    ...(me.can('restaurant:menu', false) ? [{ value: 'menu' as Tab, label: 'Menu' }] : []),
    ...(me.can('admin:audit', false) ? [{ value: 'activity' as Tab, label: 'Activity' }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.value ?? 'company');
  const menu = useResource<MenuView>(tab === 'menu' ? '/api/restaurant/menu' : null);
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
      {tab === 'rooms' ? <RoomsTab /> : null}
      {tab === 'modules' ? <ModulesTab /> : null}
      {tab === 'people' ? <PeopleTab /> : null}
      {tab === 'menu' ? <MenuEditor menu={menu.data} onChange={menu.setData} /> : null}
      {tab === 'activity' ? <ActivityTab /> : null}
    </div>
  );
}
