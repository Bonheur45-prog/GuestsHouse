import {
  activeModules,
  CORE_MODULES,
  isModule,
  readSettings,
  settingsSchema,
  type Module,
  type Settings,
  type SettingsPatch,
} from '@gh/contracts';
import { eq } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';

const TAX_KEYS: readonly (keyof Settings)[] = ['vatRatePercent', 'pricesIncludeVat', 'taxNumber'];

export interface SettingsView {
  name: string;
  currency: string;
  timezone: string;
  settings: Settings;
  planModules: Module[];
  disabledModules: Module[];
  activeModules: Module[];
}

async function read(tx: Tx, companyId: string): Promise<SettingsView> {
  const [company] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
  if (!company) fail('not_found');
  const planModules = company.planModules.filter(isModule) as Module[];
  const disabledModules = company.disabledModules.filter(isModule) as Module[];
  return {
    name: company.name,
    currency: company.currency,
    timezone: company.timezone,
    settings: readSettings(company.settings),
    planModules,
    disabledModules,
    activeModules: activeModules(planModules, disabledModules),
  };
}

export function getSettings(tx: Tx, actor: Actor): Promise<SettingsView> {
  return read(tx, actor.companyId);
}

export async function updateSettings(
  tx: Tx,
  actor: Actor,
  body: { name?: string | undefined; settings?: SettingsPatch | undefined },
): Promise<SettingsView> {
  assertCan(actor, 'admin:settings');
  const current = await read(tx, actor.companyId);
  const patch = body.settings ?? {};
  if (TAX_KEYS.some((k) => k in patch)) assertCan(actor, 'tax:settings');
  const next = settingsSchema.parse({ ...current.settings, ...patch });
  const changed = (Object.keys(patch) as (keyof Settings)[]).filter(
    (k) => JSON.stringify(current.settings[k]) !== JSON.stringify(next[k]),
  );
  const nameChanged = body.name !== undefined && body.name !== current.name;
  if (!changed.length && !nameChanged) return current;
  await tx
    .update(t.companies)
    .set({ settings: next, ...(nameChanged ? { name: body.name } : {}), updatedAt: new Date() })
    .where(eq(t.companies.id, actor.companyId));
  await audit(tx, actor, {
    action: 'settings.changed',
    entity: 'company',
    entityId: actor.companyId,
    summary: `Settings changed: ${[...(nameChanged ? ['name'] : []), ...changed].join(', ')}`,
    details: Object.fromEntries(changed.map((k) => [k, { from: current.settings[k], to: next[k] }])),
  });
  return read(tx, actor.companyId);
}

export async function switchModule(tx: Tx, actor: Actor, module: Module, on: boolean): Promise<SettingsView> {
  assertCan(actor, 'admin:settings');
  if (CORE_MODULES.includes(module)) fail('bad_request', { module: 'This part of the app is always on' });
  const current = await read(tx, actor.companyId);
  if (on && !current.planModules.includes(module)) {
    fail('module_off', undefined, 'Your plan does not include this part of the app. Contact support to add it.');
  }
  const disabled = on
    ? current.disabledModules.filter((m) => m !== module)
    : [...new Set([...current.disabledModules, module])];
  await tx
    .update(t.companies)
    .set({ disabledModules: disabled, updatedAt: new Date() })
    .where(eq(t.companies.id, actor.companyId));
  await audit(tx, actor, {
    action: on ? 'module.on' : 'module.off',
    entity: 'company',
    entityId: actor.companyId,
    summary: `${module} switched ${on ? 'on' : 'off'}`,
  });
  return read(tx, actor.companyId);
}
