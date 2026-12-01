import {
  can,
  JOB_PRIORITY_LABEL,
  JOB_STATUS_LABEL,
  newId,
  OPEN_JOB_STATUSES,
  type JobPriority,
  type JobStatus,
  type jobBody,
  type jobPatchBody,
  type JobsView,
  type JobView,
} from '@gh/contracts';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { notifyPeople, peopleWith } from './notifyService';
import { setRoomStatus } from './stayService';
import { photoToken } from './views';

type JobRow = typeof t.maintenanceJobs.$inferSelect;

const mayManage = (a: Actor, p: string) => can(a.access, 'maintenance:manage', p);
const maySee = (a: Actor, p: string) =>
  mayManage(a, p) || can(a.access, 'maintenance:work', p) || can(a.access, 'maintenance:report', p);

async function views(tx: Tx, rows: JobRow[], withEvents: boolean): Promise<JobView[]> {
  if (!rows.length) return [];
  const userIds = [...new Set(rows.flatMap((r) => [r.reportedBy, r.assigneeId]).filter((x): x is string => !!x))];
  const roomIds = [...new Set(rows.map((r) => r.roomId).filter((x): x is string => !!x))];
  const events = withEvents
    ? await tx
        .select()
        .from(t.maintenanceEvents)
        .where(
          inArray(
            t.maintenanceEvents.jobId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(asc(t.maintenanceEvents.createdAt))
    : [];
  for (const e of events) userIds.push(e.userId);
  const people = userIds.length
    ? await tx
        .select({ id: t.users.id, name: t.users.name })
        .from(t.users)
        .where(inArray(t.users.id, [...new Set(userIds)]))
    : [];
  const rooms = roomIds.length
    ? await tx.select({ id: t.rooms.id, number: t.rooms.number }).from(t.rooms).where(inArray(t.rooms.id, roomIds))
    : [];
  const name = new Map(people.map((p) => [p.id, p.name]));
  const room = new Map(rooms.map((r) => [r.id, r.number]));
  return rows.map((r) => ({
    id: r.id,
    propertyId: r.propertyId,
    roomId: r.roomId,
    roomNumber: r.roomId ? (room.get(r.roomId) ?? null) : null,
    place: r.place,
    title: r.title,
    details: r.details,
    priority: r.priority as JobPriority,
    status: r.status as JobStatus,
    holdsRoom: r.holdsRoom,
    assigneeId: r.assigneeId,
    assigneeName: r.assigneeId ? (name.get(r.assigneeId) ?? null) : null,
    reportedByName: name.get(r.reportedBy) ?? 'Someone',
    photo: photoToken(r.photoKey),
    createdAt: r.createdAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
    events: events
      .filter((e) => e.jobId === r.id)
      .map((e) => ({
        id: e.id,
        userName: name.get(e.userId) ?? 'Someone',
        text: e.text,
        createdAt: e.createdAt.toISOString(),
      })),
  }));
}

async function event(tx: Tx, actor: Actor, jobId: string, text: string) {
  await tx
    .insert(t.maintenanceEvents)
    .values({ id: newId(), companyId: actor.companyId, jobId, userId: actor.userId, text });
}

async function getJob(tx: Tx, actor: Actor, id: string): Promise<JobRow> {
  const [j] = await tx.select().from(t.maintenanceJobs).where(eq(t.maintenanceJobs.id, id)).for('update');
  if (!j || !maySee(actor, j.propertyId)) fail('not_found');
  return j;
}

export async function getJobView(tx: Tx, actor: Actor, id: string): Promise<JobView> {
  return (await views(tx, [await getJob(tx, actor, id)], true))[0]!;
}

/** Jobs at a property: open ones first by priority, then the last 30 ended ones. */
export async function listJobs(tx: Tx, actor: Actor, propertyId: string): Promise<JobsView> {
  if (!maySee(actor, propertyId)) fail('forbidden');
  const open = await tx
    .select()
    .from(t.maintenanceJobs)
    .where(and(eq(t.maintenanceJobs.propertyId, propertyId), inArray(t.maintenanceJobs.status, [...OPEN_JOB_STATUSES])))
    .orderBy(asc(t.maintenanceJobs.createdAt));
  const ended = await tx
    .select()
    .from(t.maintenanceJobs)
    .where(and(eq(t.maintenanceJobs.propertyId, propertyId), inArray(t.maintenanceJobs.status, ['done', 'cancelled'])))
    .orderBy(desc(t.maintenanceJobs.endedAt))
    .limit(30);
  const rank = { urgent: 0, normal: 1, low: 2 } as Record<string, number>;
  open.sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1));
  const workerIds = await peopleWith(tx, 'maintenance:work', propertyId);
  const workers = workerIds.length
    ? await tx
        .select({ id: t.users.id, name: t.users.name })
        .from(t.users)
        .where(inArray(t.users.id, workerIds))
        .orderBy(t.users.name)
    : [];
  return { jobs: await views(tx, [...open, ...ended], true), workers };
}

async function holdRoom(tx: Tx, actor: Actor, job: JobRow, roomId: string) {
  const [guest] = await tx
    .select({ id: t.stays.id })
    .from(t.stays)
    .where(and(eq(t.stays.roomId, roomId), eq(t.stays.status, 'in_house')));
  if (guest)
    fail('bad_request', {
      holdRoom: 'A guest is in this room. Move the guest first, then take the room out of order.',
    });
  await setRoomStatus(tx, actor, roomId, 'out_of_order', `Repair: ${job.title}`);
}

/** Gives the room back when no other open job holds it; it needs cleaning after the work. */
async function releaseRoom(tx: Tx, actor: Actor, job: JobRow) {
  if (!job.roomId) return;
  const [other] = await tx
    .select({ id: t.maintenanceJobs.id })
    .from(t.maintenanceJobs)
    .where(
      and(
        eq(t.maintenanceJobs.roomId, job.roomId),
        eq(t.maintenanceJobs.holdsRoom, true),
        ne(t.maintenanceJobs.id, job.id),
        inArray(t.maintenanceJobs.status, [...OPEN_JOB_STATUSES]),
      ),
    );
  if (other) return;
  const back = actor.access.modules.includes('housekeeping') ? 'dirty' : 'clean';
  await setRoomStatus(tx, actor, job.roomId, back, `Repair finished: ${job.title}`);
}

export async function reportJob(tx: Tx, actor: Actor, body: z.infer<typeof jobBody>): Promise<JobView> {
  assertCan(actor, 'maintenance:report', body.propertyId);
  const [existing] = await tx.select().from(t.maintenanceJobs).where(eq(t.maintenanceJobs.id, body.id));
  if (existing) return getJobView(tx, actor, existing.id);
  if (body.roomId) {
    const [room] = await tx.select().from(t.rooms).where(eq(t.rooms.id, body.roomId));
    if (!room || room.propertyId !== body.propertyId) fail('not_found');
  }
  if (body.holdRoom && !mayManage(actor, body.propertyId) && !can(actor.access, 'admin:properties', body.propertyId))
    fail('forbidden');
  const row = {
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    roomId: body.roomId ?? null,
    place: body.place ?? null,
    title: body.title,
    details: body.details ?? null,
    priority: body.priority,
    holdsRoom: Boolean(body.holdRoom && body.roomId),
    reportedBy: actor.userId,
  };
  await tx.insert(t.maintenanceJobs).values(row);
  const [job] = await tx.select().from(t.maintenanceJobs).where(eq(t.maintenanceJobs.id, body.id));
  if (row.holdsRoom) await holdRoom(tx, actor, job!, body.roomId!);
  await event(tx, actor, body.id, `Reported${row.holdsRoom ? ', room taken out of order' : ''}`);
  const where = (await views(tx, [job!], false))[0]!;
  const label = where.roomNumber ? `Room ${where.roomNumber}` : where.place;
  // Managers hear of every job; for an urgent one, everyone who does repairs too.
  const managers = await peopleWith(tx, 'maintenance:manage', body.propertyId);
  const workers = body.priority === 'urgent' ? await peopleWith(tx, 'maintenance:work', body.propertyId) : [];
  await notifyPeople(tx, actor, [...new Set([...managers, ...workers])], {
    propertyId: body.propertyId,
    kind: 'maintenance',
    title: `${body.priority === 'urgent' ? 'Urgent: ' : ''}${label}: ${body.title}`,
    body: `Reported by ${actor.userName}.${body.details ? ` ${body.details}` : ''}`,
    link: `/maintenance?job=${body.id}`,
  });
  return getJobView(tx, actor, body.id);
}

export async function updateJob(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof jobPatchBody>,
): Promise<JobView> {
  const job = await getJob(tx, actor, id);
  const manage = mayManage(actor, job.propertyId);
  const mine = job.assigneeId === actor.userId && can(actor.access, 'maintenance:work', job.propertyId);
  const ended = job.status === 'done' || job.status === 'cancelled';
  if ((body.priority || body.assigneeId !== undefined || body.holdRoom !== undefined) && !manage) fail('forbidden');
  if (body.status && !(manage || mine)) fail('forbidden');
  if (body.status === 'cancelled' && !manage) fail('forbidden');
  if (body.note && !(manage || mine || job.reportedBy === actor.userId)) fail('forbidden');
  if (ended && (body.status || body.assigneeId !== undefined || body.holdRoom !== undefined))
    fail('bad_request', { status: 'This job has ended. Report a new one if the problem is back.' });

  const set: Partial<JobRow> = { updatedAt: new Date() };
  if (body.priority && body.priority !== job.priority) {
    set.priority = body.priority;
    await event(tx, actor, id, `Priority: ${JOB_PRIORITY_LABEL[body.priority]}`);
  }
  if (body.assigneeId !== undefined && body.assigneeId !== job.assigneeId) {
    if (body.assigneeId) {
      const workers = await peopleWith(tx, 'maintenance:work', job.propertyId);
      if (!workers.includes(body.assigneeId))
        fail('bad_request', { assigneeId: 'This person does not do repairs here' });
      const [u] = await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, body.assigneeId));
      await event(tx, actor, id, `Given to ${u?.name ?? 'someone'}`);
      await notifyPeople(tx, actor, [body.assigneeId], {
        propertyId: job.propertyId,
        kind: 'maintenance',
        title: `New job for you: ${job.title}`,
        body: `${actor.userName} gave you this job.`,
        link: `/maintenance?job=${id}`,
      });
    } else await event(tx, actor, id, 'No longer given to anyone');
    set.assigneeId = body.assigneeId;
  }
  if (body.holdRoom !== undefined && body.holdRoom !== job.holdsRoom) {
    if (!job.roomId) fail('bad_request', { holdRoom: 'This job is not about a room' });
    set.holdsRoom = body.holdRoom;
    if (body.holdRoom) await holdRoom(tx, actor, job, job.roomId);
    await event(tx, actor, id, body.holdRoom ? 'Room taken out of order' : 'Room no longer held for this job');
  }
  if (body.status && body.status !== job.status) {
    set.status = body.status;
    if (body.status === 'done' || body.status === 'cancelled') set.endedAt = new Date();
    await event(tx, actor, id, JOB_STATUS_LABEL[body.status]);
  }
  if (body.note) await event(tx, actor, id, body.note);
  await tx.update(t.maintenanceJobs).set(set).where(eq(t.maintenanceJobs.id, id));
  const after = { ...job, ...set } as JobRow;
  const releasing = job.holdsRoom && (set.holdsRoom === false || set.status === 'done' || set.status === 'cancelled');
  if (releasing) await releaseRoom(tx, actor, after);
  if (set.status === 'done' || set.status === 'cancelled')
    await audit(tx, actor, {
      action: `maintenance.${set.status}`,
      entity: 'maintenance_job',
      entityId: id,
      summary: `${JOB_STATUS_LABEL[set.status]}: ${job.title}`,
    });
  if (set.status === 'done' && job.reportedBy !== actor.userId)
    await notifyPeople(tx, actor, [job.reportedBy], {
      propertyId: job.propertyId,
      kind: 'maintenance',
      title: `Fixed: ${job.title}`,
      body: `${actor.userName} marked the job you reported as fixed.`,
      link: `/maintenance?job=${id}`,
    });
  return getJobView(tx, actor, id);
}

/** Jobs given to this person and still open, for Today. */
export async function myOpenJobs(tx: Tx, actor: Actor): Promise<number> {
  const rows = await tx
    .select({ id: t.maintenanceJobs.id })
    .from(t.maintenanceJobs)
    .where(
      and(eq(t.maintenanceJobs.assigneeId, actor.userId), inArray(t.maintenanceJobs.status, [...OPEN_JOB_STATUSES])),
    );
  return rows.length;
}
