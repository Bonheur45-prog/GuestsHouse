import {
  activeModules,
  ALL_PERMISSIONS,
  buildAccess,
  can,
  isModule,
  newId,
  OWNER_ROLE_KEY,
  type InboxView,
  type Module,
  type NotificationKind,
  type Permission,
} from '@gh/contracts';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import type { Actor } from './actor';
import { unreadMessages } from './messageService';

/** Everyone active in the company whose permissions include `permission` on the property. */
export async function peopleWith(tx: Tx, permission: Permission, propertyId: string | null): Promise<string[]> {
  const [company] = await tx.select().from(t.companies).limit(1);
  if (!company) return [];
  const modules = activeModules(
    company.planModules.filter(isModule) as Module[],
    company.disabledModules.filter(isModule) as Module[],
  );
  const rows = await tx
    .select({
      userId: t.roleAssignments.userId,
      key: t.roles.key,
      permissions: t.roles.permissions,
      propertyId: t.roleAssignments.propertyId,
    })
    .from(t.roleAssignments)
    .innerJoin(t.roles, eq(t.roles.id, t.roleAssignments.roleId))
    .innerJoin(t.users, eq(t.users.id, t.roleAssignments.userId))
    .where(eq(t.users.status, 'active'));
  const byUser = new Map<string, typeof rows>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  const out: string[] = [];
  for (const [userId, held] of byUser) {
    const isOwner = held.some((h) => h.key === OWNER_ROLE_KEY && h.propertyId === null);
    const access = buildAccess(
      modules,
      held.map((h) => (h.key === OWNER_ROLE_KEY ? { ...h, permissions: ALL_PERMISSIONS } : h)),
      isOwner,
    );
    if (can(access, permission, propertyId ?? undefined)) out.push(userId);
  }
  return out;
}

/**
 * Puts a notice in the inbox of everyone who holds `permission` on the property, except the
 * person who caused it. Runs in the event's own transaction, so it exists only if the event does.
 */
export async function notify(
  tx: Tx,
  actor: Actor,
  n: {
    permission: Permission;
    propertyId: string | null;
    kind: NotificationKind;
    title: string;
    body: string;
    link?: string;
  },
): Promise<void> {
  const to = (await peopleWith(tx, n.permission, n.propertyId)).filter((id) => id !== actor.userId);
  if (!to.length) return;
  await tx.insert(t.notifications).values(
    to.map((userId) => ({
      id: newId(),
      companyId: actor.companyId,
      userId,
      propertyId: n.propertyId,
      kind: n.kind,
      title: n.title,
      body: n.body,
      link: n.link ?? null,
    })),
  );
}

/** Puts a notice in the inbox of the given people (never the person who caused it). */
export async function notifyPeople(
  tx: Tx,
  actor: Actor,
  userIds: string[],
  n: { propertyId: string | null; kind: NotificationKind; title: string; body: string; link?: string },
): Promise<void> {
  const to = userIds.filter((id) => id !== actor.userId);
  if (!to.length) return;
  await tx.insert(t.notifications).values(
    to.map((userId) => ({
      id: newId(),
      companyId: actor.companyId,
      userId,
      propertyId: n.propertyId,
      kind: n.kind,
      title: n.title,
      body: n.body,
      link: n.link ?? null,
    })),
  );
}

export async function inbox(tx: Tx, actor: Actor): Promise<InboxView> {
  const rows = await tx
    .select()
    .from(t.notifications)
    .where(eq(t.notifications.userId, actor.userId))
    .orderBy(desc(t.notifications.createdAt))
    .limit(50);
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(t.notifications)
    .where(and(eq(t.notifications.userId, actor.userId), isNull(t.notifications.readAt)));
  return {
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind as NotificationKind,
      title: r.title,
      body: r.body,
      link: r.link,
      propertyId: r.propertyId,
      createdAt: r.createdAt.toISOString(),
      read: r.readAt !== null,
    })),
    unread: count?.n ?? 0,
    unreadMessages: await unreadMessages(tx, actor),
  };
}

/** Marks the given notices (or all of them) as read. Only one's own notices can be marked. */
export async function markRead(tx: Tx, actor: Actor, ids?: string[]): Promise<InboxView> {
  await tx
    .update(t.notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(t.notifications.userId, actor.userId),
        isNull(t.notifications.readAt),
        ...(ids ? [inArray(t.notifications.id, ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])] : []),
      ),
    );
  return inbox(tx, actor);
}
