import {
  newId,
  type AnnouncementTone,
  type AnnouncementView,
  type announcementBody,
  type PlatformActivityView,
  type SupportAccessView,
  type supportGrantBody,
} from '@gh/contracts';
import { and, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import type { z } from 'zod';
import { asPlatform, PLATFORM_REASON, t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { platformLog } from './platformLog';

/*
 * Support access: the owner lets GuestsHouse support look at the company, read-only, for a few
 * hours. Support can not change anything and never sees guests' ID numbers. Every look is in
 * the company's own audit log and in the platform's.
 */

export async function supportAccess(tx: Tx, actor: Actor): Promise<SupportAccessView> {
  assertCan(actor, 'admin:settings');
  const [active] = await tx
    .select({
      id: t.supportGrants.id,
      endsAt: t.supportGrants.endsAt,
      reason: t.supportGrants.reason,
      grantedBy: t.users.name,
    })
    .from(t.supportGrants)
    .innerJoin(t.users, eq(t.users.id, t.supportGrants.grantedBy))
    .where(and(isNull(t.supportGrants.endedAt), gt(t.supportGrants.endsAt, new Date())))
    .orderBy(desc(t.supportGrants.endsAt))
    .limit(1);
  const looks = await tx
    .select({ at: t.auditLog.at, by: t.auditLog.actorName })
    .from(t.auditLog)
    .where(eq(t.auditLog.action, 'support.opened'))
    .orderBy(desc(t.auditLog.at))
    .limit(20);
  return {
    active: active
      ? { id: active.id, endsAt: active.endsAt.toISOString(), grantedBy: active.grantedBy, reason: active.reason }
      : null,
    looks: looks.map((l) => ({ at: l.at.toISOString(), by: l.by ?? 'GuestsHouse support' })),
  };
}

export async function grantSupport(tx: Tx, actor: Actor, body: z.infer<typeof supportGrantBody>) {
  assertCan(actor, 'admin:settings');
  await tx
    .update(t.supportGrants)
    .set({ endedAt: new Date() })
    .where(and(isNull(t.supportGrants.endedAt), gt(t.supportGrants.endsAt, new Date())));
  const endsAt = new Date(Date.now() + body.hours * 3_600_000);
  await tx.insert(t.supportGrants).values({
    id: newId(),
    companyId: actor.companyId,
    grantedBy: actor.userId,
    reason: body.reason ?? null,
    endsAt,
  });
  await audit(tx, actor, {
    action: 'support.granted',
    entity: 'company',
    entityId: actor.companyId,
    summary: `Support may look, read-only, for ${body.hours} hour${body.hours === 1 ? '' : 's'}`,
  });
  return supportAccess(tx, actor);
}

export async function endSupport(tx: Tx, actor: Actor) {
  assertCan(actor, 'admin:settings');
  const ended = await tx
    .update(t.supportGrants)
    .set({ endedAt: new Date() })
    .where(and(isNull(t.supportGrants.endedAt), gt(t.supportGrants.endsAt, new Date())))
    .returning({ id: t.supportGrants.id });
  if (ended.length)
    await audit(tx, actor, {
      action: 'support.ended',
      entity: 'company',
      entityId: actor.companyId,
      summary: 'Support access ended',
    });
  return supportAccess(tx, actor);
}

/**
 * A platform admin opens a company's app, read-only. Refused unless the owner's support access
 * is open. Returns when the look must end (the grant's end, at most one hour).
 */
export async function openSupport(adminId: string, companyId: string): Promise<Date> {
  return asPlatform(PLATFORM_REASON.support, async (tx) => {
    const [grant] = await tx
      .select()
      .from(t.supportGrants)
      .where(
        and(
          eq(t.supportGrants.companyId, companyId),
          isNull(t.supportGrants.endedAt),
          gt(t.supportGrants.endsAt, new Date()),
        ),
      )
      .orderBy(desc(t.supportGrants.endsAt))
      .limit(1);
    if (!grant)
      fail('forbidden', undefined, 'The owner has not allowed support access. They can in Settings, Company.');
    const [admin] = await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, adminId));
    const who = `${admin?.name ?? 'GuestsHouse'} (GuestsHouse support)`;
    await audit(
      tx,
      { userId: adminId, userName: who, companyId },
      {
        action: 'support.opened',
        entity: 'company',
        entityId: companyId,
        summary: `${who} looked, read-only`,
      },
    );
    await platformLog(tx, adminId, 'support.opened', 'Opened the company read-only', companyId);
    return new Date(Math.min(grant.endsAt.getTime(), Date.now() + 3_600_000));
  });
}

// ---------------------------------------------------------------- announcements

const view = (a: typeof t.announcements.$inferSelect): AnnouncementView => ({
  id: a.id,
  title: a.title,
  body: a.body,
  tone: a.tone as AnnouncementTone,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt?.toISOString() ?? null,
});

/** The announcements showing now. Everyone may read them. */
export async function currentAnnouncements(tx: Tx): Promise<AnnouncementView[]> {
  const now = new Date();
  const rows = await tx
    .select()
    .from(t.announcements)
    .where(and(lte(t.announcements.startsAt, now), or(isNull(t.announcements.endsAt), gt(t.announcements.endsAt, now))))
    .orderBy(desc(t.announcements.startsAt))
    .limit(3);
  return rows.map(view);
}

export async function listAnnouncements(): Promise<AnnouncementView[]> {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) =>
    (await tx.select().from(t.announcements).orderBy(desc(t.announcements.startsAt)).limit(50)).map(view),
  );
}

export async function createAnnouncement(adminId: string, body: z.infer<typeof announcementBody>) {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [again] = await tx
      .select({ id: t.announcements.id })
      .from(t.announcements)
      .where(eq(t.announcements.id, body.id));
    if (again) return;
    await tx.insert(t.announcements).values({
      id: body.id,
      title: body.title,
      body: body.body,
      tone: body.tone,
      endsAt: body.endsOn ? new Date(`${body.endsOn}T21:59:59Z`) : null,
      byUserId: adminId,
    });
    await platformLog(tx, adminId, 'announcement.created', `Announcement: ${body.title}`);
  });
  return listAnnouncements();
}

export async function endAnnouncement(adminId: string, id: string) {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [a] = await tx.select().from(t.announcements).where(eq(t.announcements.id, id));
    if (!a) fail('not_found');
    await tx.update(t.announcements).set({ endsAt: new Date() }).where(eq(t.announcements.id, id));
    await platformLog(tx, adminId, 'announcement.ended', `Announcement ended: ${a.title}`);
  });
  return listAnnouncements();
}

// ---------------------------------------------------------------- the platform's own log

export async function platformActivity(): Promise<PlatformActivityView[]> {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const rows = await tx.select().from(t.platformAudit).orderBy(desc(t.platformAudit.at)).limit(200);
    const ids = [...new Set(rows.map((r) => r.companyId).filter((x): x is string => Boolean(x)))];
    const names = ids.length
      ? await tx
          .select({ id: t.companies.id, name: t.companies.name })
          .from(t.companies)
          .where(inArray(t.companies.id, ids))
      : [];
    return rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      byName: r.byName,
      action: r.action,
      companyId: r.companyId,
      companyName: names.find((n) => n.id === r.companyId)?.name ?? null,
      summary: r.summary,
    }));
  });
}
