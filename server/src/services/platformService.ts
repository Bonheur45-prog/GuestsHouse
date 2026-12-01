import { isModule, type BillingCycle, type Module, type PlatformCompanyView } from '@gh/contracts';
import { billingOf, owedByCompany } from './billingService';
import type { platformCompanyPatchBody } from '@gh/contracts';
import type { z } from 'zod';
import { desc, eq, sql } from 'drizzle-orm';
import { asPlatform, PLATFORM_REASON, t } from '../data';
import { fail } from '../lib/errors';
import { audit } from './audit';

/**
 * What the Platform Super Admin sees and changes: each company's plan, modules and status.
 * The Super Admin never reads a company's guests, stays or money through here.
 */
export async function listCompanies(): Promise<PlatformCompanyView[]> {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const rows = await tx.select().from(t.companies).orderBy(desc(t.companies.createdAt));
    const stats = await tx.execute<{
      company_id: string;
      properties: number;
      rooms: number;
      people: number;
      owner: string | null;
      last: Date | null;
      stays: number;
      support: Date | null;
    }>(sql`
      select c.id as company_id,
        (select count(*)::int from properties p where p.company_id = c.id and p.archived_at is null) as properties,
        (select count(*)::int from rooms r where r.company_id = c.id and r.archived_at is null) as rooms,
        (select count(*)::int from users u where u.company_id = c.id) as people,
        (select u.email from users u join role_assignments ra on ra.user_id = u.id join roles ro on ro.id = ra.role_id
           where u.company_id = c.id and ro.key = 'owner' order by u.created_at limit 1) as owner,
        (select max(a.created_at) from audit_log a where a.company_id = c.id) as last,
        (select count(*)::int from stays s where s.company_id = c.id and s.created_at > now() - interval '30 days') as stays,
        (select max(g.ends_at) from support_grants g where g.company_id = c.id and g.ended_at is null and g.ends_at > now()) as support
      from companies c`);
    const plans = await tx.select({ id: t.plans.id, name: t.plans.name }).from(t.plans);
    const owed = await owedByCompany(tx);
    const by = new Map(stats.rows.map((s) => [s.company_id, s]));
    return rows.map((c) => {
      const s = by.get(c.id);
      return {
        id: c.id,
        name: c.name,
        status: c.status as PlatformCompanyView['status'],
        plan: c.plan,
        planModules: c.planModules.filter(isModule) as Module[],
        trialEndsAt: c.trialEndsAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        ownerEmail: s?.owner ?? null,
        properties: s?.properties ?? 0,
        rooms: s?.rooms ?? 0,
        people: s?.people ?? 0,
        lastActivityAt: s?.last ? new Date(s.last).toISOString() : null,
        planId: c.planId,
        planName: plans.find((p) => p.id === c.planId)?.name ?? null,
        cycle: c.billingCycle as BillingCycle,
        paidUntil: c.paidUntil,
        billing: billingOf(c),
        owed: owed.get(c.id) ?? 0,
        staysLast30: s?.stays ?? 0,
        supportUntil: s?.support ? new Date(s.support).toISOString() : null,
      };
    });
  });
}

export async function updateCompany(
  adminId: string,
  id: string,
  body: z.infer<typeof platformCompanyPatchBody>,
): Promise<PlatformCompanyView[]> {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [company] = await tx.select().from(t.companies).where(eq(t.companies.id, id));
    if (!company) fail('not_found');
    await tx
      .update(t.companies)
      .set({
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.planModules !== undefined ? { planModules: body.planModules } : {}),
        ...(body.plan !== undefined ? { plan: body.plan } : {}),
        ...(body.trialEndsAt !== undefined ? { trialEndsAt: new Date(`${body.trialEndsAt}T23:59:59Z`) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(t.companies.id, id));
    const [admin] = await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, adminId));
    await audit(
      tx,
      null,
      {
        action: 'platform.company_changed',
        entity: 'company',
        entityId: id,
        summary: `Platform changed: ${Object.keys(body).join(', ')}`,
        details: { by: admin?.name ?? 'Platform', ...body },
      },
      id,
    );
  });
  return listCompanies();
}
