import {
  activeModules,
  ALL_PERMISSIONS,
  billingStatus,
  buildAccess,
  isModule,
  OWNER_ROLE_KEY,
  zonedNow,
  type Module,
} from '@gh/contracts';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import type { Actor } from '../services/actor';

/**
 * Works out who the caller is and what they may do, inside their company's transaction.
 * Refuses a suspended person or company even if their token is still valid.
 */
export async function loadActor(tx: Tx, userId: string, companyId: string): Promise<Actor> {
  const [user] = await tx
    .select({ id: t.users.id, name: t.users.name, status: t.users.status, companyId: t.users.companyId })
    .from(t.users)
    .where(and(eq(t.users.id, userId), eq(t.users.companyId, companyId)));
  if (!user) fail('not_logged_in');
  if (user.status !== 'active') fail('account_suspended');

  const [company] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
  if (!company) fail('not_logged_in');
  if (company.status === 'suspended') fail('company_suspended');

  const held = await tx
    .select({ key: t.roles.key, permissions: t.roles.permissions, propertyId: t.roleAssignments.propertyId })
    .from(t.roleAssignments)
    .innerJoin(t.roles, eq(t.roles.id, t.roleAssignments.roleId))
    .where(eq(t.roleAssignments.userId, userId));

  const planModules = company.planModules.filter(isModule) as Module[];
  const disabledModules = company.disabledModules.filter(isModule) as Module[];
  const modules = activeModules(planModules, disabledModules);
  const isOwner = held.some((h) => h.key === OWNER_ROLE_KEY && h.propertyId === null);

  return {
    userId: user.id,
    userName: user.name,
    companyId,
    // The Owner role always holds every permission, including ones added after it was made.
    access: buildAccess(
      modules,
      held.map((h) => (h.key === OWNER_ROLE_KEY ? { ...h, permissions: ALL_PERMISSIONS } : h)),
      isOwner,
    ),
    company: {
      name: company.name,
      timezone: company.timezone,
      currency: company.currency,
      settings: company.settings,
      planModules,
      disabledModules,
    },
    billing: billingStatus({
      status: company.status,
      trialEndsOn: company.trialEndsAt ? zonedNow(company.timezone, company.trialEndsAt).day : null,
      paidUntil: company.paidUntil,
      today: zonedNow(company.timezone).day,
    }),
  };
}

/** Every permission except seeing guests' ID numbers: support never needs them (build rule 13). */
const SUPPORT_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== 'frontdesk:guest_id');

/**
 * A platform admin looking at a company, read-only. Only while the owner's support access is
 * open; every write is refused before it reaches a service (see requirePermission.ts).
 */
export async function loadSupportActor(tx: Tx, adminId: string, companyId: string): Promise<Actor> {
  const [grant] = await tx
    .select({ id: t.supportGrants.id })
    .from(t.supportGrants)
    .where(
      and(
        eq(t.supportGrants.companyId, companyId),
        isNull(t.supportGrants.endedAt),
        gt(t.supportGrants.endsAt, new Date()),
      ),
    );
  if (!grant) fail('not_logged_in');
  const [company] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
  if (!company) fail('not_logged_in');
  const planModules = company.planModules.filter(isModule) as Module[];
  const disabledModules = company.disabledModules.filter(isModule) as Module[];
  return {
    userId: adminId,
    userName: 'GuestsHouse support',
    companyId,
    access: buildAccess(
      activeModules(planModules, disabledModules),
      [{ permissions: SUPPORT_PERMISSIONS, propertyId: null }],
      false,
    ),
    company: {
      name: company.name,
      timezone: company.timezone,
      currency: company.currency,
      settings: company.settings,
      planModules,
      disabledModules,
    },
    billing: billingStatus({
      status: company.status,
      trialEndsOn: company.trialEndsAt ? zonedNow(company.timezone, company.trialEndsAt).day : null,
      paidUntil: company.paidUntil,
      today: zonedNow(company.timezone).day,
    }),
    support: true,
  };
}
