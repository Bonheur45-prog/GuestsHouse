import type { messageBody, MessageView, ThreadDetail, ThreadView } from '@gh/contracts';
import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import type { Actor } from './actor';
import { visiblePropertyIds } from './propertyService';

type Target = { kind: 'group'; propertyId: string } | { kind: 'direct'; userId: string };

function parseThread(thread: string): Target {
  const id = thread.slice(2);
  return thread.startsWith('p:') ? { kind: 'group', propertyId: id } : { kind: 'direct', userId: id };
}

/** Checks the caller may take part in the conversation, and returns its name. */
async function threadName(tx: Tx, actor: Actor, target: Target): Promise<string> {
  if (target.kind === 'group') {
    const visible = await visiblePropertyIds(tx, actor);
    if (!visible.includes(target.propertyId)) fail('not_found');
    const [p] = await tx
      .select({ name: t.properties.name })
      .from(t.properties)
      .where(eq(t.properties.id, target.propertyId));
    if (!p) fail('not_found');
    return `${p.name}, all staff`;
  }
  if (target.userId === actor.userId) fail('bad_request', { thread: 'You cannot write to yourself' });
  const [u] = await tx
    .select({ name: t.users.name, status: t.users.status })
    .from(t.users)
    .where(and(eq(t.users.id, target.userId), eq(t.users.companyId, actor.companyId)));
  if (!u) fail('not_found');
  return u.name;
}

function whereThread(actor: Actor, target: Target) {
  return target.kind === 'group'
    ? eq(t.messages.propertyId, target.propertyId)
    : or(
        and(eq(t.messages.fromUserId, actor.userId), eq(t.messages.toUserId, target.userId)),
        and(eq(t.messages.fromUserId, target.userId), eq(t.messages.toUserId, actor.userId)),
      );
}

async function readsOf(tx: Tx, actor: Actor): Promise<Map<string, Date>> {
  const rows = await tx.select().from(t.messageReads).where(eq(t.messageReads.userId, actor.userId));
  return new Map(rows.map((r) => [r.thread, r.readAt]));
}

async function names(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function view(actor: Actor, m: typeof t.messages.$inferSelect, who: Map<string, string>): MessageView {
  return {
    id: m.id,
    fromUserId: m.fromUserId,
    fromName: who.get(m.fromUserId) ?? 'Someone',
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    mine: m.fromUserId === actor.userId,
  };
}

async function unreadIn(tx: Tx, actor: Actor, target: Target, since: Date | undefined): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(t.messages)
    .where(
      and(
        whereThread(actor, target),
        ne(t.messages.fromUserId, actor.userId),
        ...(since ? [gt(t.messages.createdAt, since)] : []),
      ),
    );
  return row?.n ?? 0;
}

/** Every conversation the person is in: each property's group, then people they have written with. */
export async function threads(tx: Tx, actor: Actor): Promise<ThreadView[]> {
  const reads = await readsOf(tx, actor);
  const visible = await visiblePropertyIds(tx, actor);
  const out: ThreadView[] = [];
  const props = visible.length
    ? await tx
        .select({ id: t.properties.id, name: t.properties.name })
        .from(t.properties)
        .where(and(inArray(t.properties.id, visible), isNull(t.properties.archivedAt)))
    : [];
  const direct = await tx
    .select({ from: t.messages.fromUserId, to: t.messages.toUserId })
    .from(t.messages)
    .where(or(eq(t.messages.fromUserId, actor.userId), eq(t.messages.toUserId, actor.userId)))
    .groupBy(t.messages.fromUserId, t.messages.toUserId);
  const others = [
    ...new Set(direct.map((d) => (d.from === actor.userId ? d.to : d.from)).filter((x): x is string => !!x)),
  ];
  const targets: { thread: string; name: string; target: Target }[] = [
    ...props.map((p) => ({
      thread: `p:${p.id}`,
      name: `${p.name}, all staff`,
      target: { kind: 'group', propertyId: p.id } as Target,
    })),
  ];
  const who = await names(tx, others);
  for (const o of others)
    targets.push({ thread: `u:${o}`, name: who.get(o) ?? 'Someone', target: { kind: 'direct', userId: o } });

  for (const x of targets) {
    const [last] = await tx
      .select()
      .from(t.messages)
      .where(whereThread(actor, x.target))
      .orderBy(desc(t.messages.createdAt))
      .limit(1);
    const lastWho = last ? await names(tx, [last.fromUserId]) : new Map<string, string>();
    out.push({
      thread: x.thread,
      name: x.name,
      isGroup: x.target.kind === 'group',
      last: last ? view(actor, last, lastWho) : null,
      unread: await unreadIn(tx, actor, x.target, reads.get(x.thread)),
    });
  }
  // Groups first, then the most recent conversations.
  return out.sort(
    (a, b) => Number(b.isGroup) - Number(a.isGroup) || (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? ''),
  );
}

export async function unreadMessages(tx: Tx, actor: Actor): Promise<number> {
  const list = await threads(tx, actor);
  return list.reduce((n, x) => n + x.unread, 0);
}

/** The last 100 messages of a conversation; reading it marks it read. */
export async function thread(tx: Tx, actor: Actor, key: string): Promise<ThreadDetail> {
  const target = parseThread(key);
  const name = await threadName(tx, actor, target);
  const rows = await tx
    .select()
    .from(t.messages)
    .where(whereThread(actor, target))
    .orderBy(desc(t.messages.createdAt))
    .limit(100);
  const who = await names(tx, [...new Set(rows.map((r) => r.fromUserId))]);
  await tx
    .insert(t.messageReads)
    .values({ companyId: actor.companyId, userId: actor.userId, thread: key, readAt: new Date() })
    .onConflictDoUpdate({ target: [t.messageReads.userId, t.messageReads.thread], set: { readAt: new Date() } });
  return {
    thread: key,
    name,
    isGroup: target.kind === 'group',
    messages: rows.reverse().map((m) => view(actor, m, who)),
  };
}

/** Sends a message. Sending the same id twice answers with the conversation, unchanged. */
export async function send(tx: Tx, actor: Actor, body: z.infer<typeof messageBody>): Promise<ThreadDetail> {
  const target = parseThread(body.thread);
  await threadName(tx, actor, target);
  if (target.kind === 'direct') {
    const [u] = await tx.select({ status: t.users.status }).from(t.users).where(eq(t.users.id, target.userId));
    if (u?.status !== 'active') fail('bad_request', { thread: 'This person can no longer receive messages' });
  }
  const [existing] = await tx.select({ id: t.messages.id }).from(t.messages).where(eq(t.messages.id, body.id));
  if (!existing)
    await tx.insert(t.messages).values({
      id: body.id,
      companyId: actor.companyId,
      fromUserId: actor.userId,
      propertyId: target.kind === 'group' ? target.propertyId : null,
      toUserId: target.kind === 'direct' ? target.userId : null,
      body: body.body,
    });
  return thread(tx, actor, body.thread);
}

/** Colleagues one can start a conversation with. */
export async function colleagues(tx: Tx, actor: Actor): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(and(eq(t.users.companyId, actor.companyId), eq(t.users.status, 'active'), ne(t.users.id, actor.userId)))
    .orderBy(t.users.name);
}
