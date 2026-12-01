import { ALL_PERMISSIONS, newId, OWNER_ROLE_KEY, type Permission, type PersonView, type RoleView } from '@gh/contracts';
import { readSettings } from '@gh/contracts';
import type { personBody, personPatchBody, roleBody, rolePatchBody } from '@gh/contracts';
import type { z } from 'zod';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { endAllSessions } from '../auth/authService';
import { newRefreshToken } from '../auth/tokens';
import { hashPassword } from '../auth/passwords';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { iso, photoToken } from './views';

/**
 * Staff and roles. Every change to who may do what is written to the audit log.
 * Rules that keep a company from locking itself out:
 *   - the Owner role can not be edited or removed;
 *   - the last active owner can not be suspended or lose the Owner role;
 *   - only an owner can give or take the Owner role.
 */

async function ownerRoleId(tx: Tx): Promise<string> {
  const [role] = await tx.select({ id: t.roles.id }).from(t.roles).where(eq(t.roles.key, OWNER_ROLE_KEY));
  return role!.id;
}

export async function listPeople(tx: Tx, actor: Actor): Promise<PersonView[]> {
  assertCan(actor, 'admin:people');
  const users = await tx
    .select()
    .from(t.users)
    .where(eq(t.users.companyId, actor.companyId))
    .orderBy(asc(t.users.name));
  const held = await tx
    .select({
      userId: t.roleAssignments.userId,
      roleId: t.roles.id,
      roleName: t.roles.name,
      key: t.roles.key,
      propertyId: t.roleAssignments.propertyId,
    })
    .from(t.roleAssignments)
    .innerJoin(t.roles, eq(t.roles.id, t.roleAssignments.roleId));
  return users.map((u) => {
    const mine = held.filter((h) => h.userId === u.id);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      status: u.status as PersonView['status'],
      isOwner: mine.some((h) => h.key === OWNER_ROLE_KEY && h.propertyId === null),
      roles: mine.map((h) => ({ roleId: h.roleId, roleName: h.roleName, propertyId: h.propertyId })),
      lastLoginAt: iso(u.lastLoginAt),
      photo: photoToken(u.photoKey),
    };
  });
}

async function checkRoles(tx: Tx, actor: Actor, roles: { roleId: string; propertyId: string | null }[]): Promise<void> {
  const ids = [...new Set(roles.map((r) => r.roleId))];
  const found = await tx.select({ id: t.roles.id, key: t.roles.key }).from(t.roles).where(inArray(t.roles.id, ids));
  if (found.length !== ids.length) fail('bad_request', { roles: 'Choose roles of this company' });
  const owner = found.find((r) => r.key === OWNER_ROLE_KEY);
  if (owner) {
    if (!actor.access.isOwner) fail('forbidden', undefined, 'Only an owner can make someone an owner.');
    if (roles.some((r) => r.roleId === owner.id && r.propertyId !== null))
      fail('bad_request', { roles: 'The Owner role is for every property' });
  }
  const props = [...new Set(roles.map((r) => r.propertyId).filter((p): p is string => Boolean(p)))];
  if (props.length) {
    const rows = await tx.select({ id: t.properties.id }).from(t.properties).where(inArray(t.properties.id, props));
    if (rows.length !== props.length) fail('bad_request', { roles: 'Choose properties of this company' });
  }
}

async function activeOwners(tx: Tx, exceptUserId?: string): Promise<number> {
  const ownerId = await ownerRoleId(tx);
  const [row] = await tx
    .select({ n: sql<number>`count(distinct ${t.users.id})::int` })
    .from(t.roleAssignments)
    .innerJoin(t.users, eq(t.users.id, t.roleAssignments.userId))
    .where(
      and(
        eq(t.roleAssignments.roleId, ownerId),
        eq(t.users.status, 'active'),
        ...(exceptUserId ? [ne(t.users.id, exceptUserId)] : []),
      ),
    );
  return row?.n ?? 0;
}

export async function addPerson(tx: Tx, actor: Actor, body: z.infer<typeof personBody>): Promise<PersonView[]> {
  assertCan(actor, 'admin:people');
  await checkRoles(tx, actor, body.roles);
  const [taken] = await tx
    .execute<{ id: string }>(sql`select id from users where lower(email) = ${body.email.toLowerCase()}`)
    .then((r) => r.rows);
  // RLS hides other companies' people, so the unique index is the final word on the email.
  if (taken) fail('email_taken');
  const id = newId();
  await tx.insert(t.users).values({
    id,
    companyId: actor.companyId,
    name: body.name,
    email: body.email.toLowerCase(),
    phone: body.phone ?? null,
    // Invited people choose their own password from the email; until then no password works.
    passwordHash: await hashPassword(body.password ?? newRefreshToken()),
    mustChangePassword: true,
  });
  for (const r of body.roles) {
    await tx
      .insert(t.roleAssignments)
      .values({ id: newId(), companyId: actor.companyId, userId: id, roleId: r.roleId, propertyId: r.propertyId });
  }
  await audit(tx, actor, {
    action: 'person.added',
    entity: 'user',
    entityId: id,
    summary: `${body.name} added with ${body.roles.length} role(s)`,
  });
  return listPeople(tx, actor);
}

export async function updatePerson(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof personPatchBody>,
): Promise<PersonView[]> {
  assertCan(actor, 'admin:people');
  const people = await listPeople(tx, actor);
  const person = people.find((p) => p.id === id);
  if (!person) fail('not_found');
  if (person.isOwner && !actor.access.isOwner) fail('forbidden', undefined, 'Only an owner can change an owner.');
  const loseOwner = body.roles && person.isOwner && !(await rolesIncludeOwner(tx, body.roles));
  const suspend = body.status === 'suspended' && person.status === 'active';
  if ((loseOwner || (suspend && person.isOwner)) && (await activeOwners(tx, id)) === 0) fail('last_owner');
  if (id === actor.userId && suspend) fail('bad_request', { status: 'You can not suspend yourself' });

  await tx
    .update(t.users)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.users.id, id));
  if (body.roles) {
    await checkRoles(tx, actor, body.roles);
    await tx.delete(t.roleAssignments).where(eq(t.roleAssignments.userId, id));
    for (const r of body.roles) {
      await tx
        .insert(t.roleAssignments)
        .values({ id: newId(), companyId: actor.companyId, userId: id, roleId: r.roleId, propertyId: r.propertyId });
    }
    await audit(tx, actor, {
      action: 'person.roles',
      entity: 'user',
      entityId: id,
      summary: `${person.name}'s roles changed`,
      details: { roles: body.roles },
    });
  }
  if (body.status && body.status !== person.status) {
    if (suspend) await endAllSessions(tx, id);
    await audit(tx, actor, {
      action: suspend ? 'person.suspended' : 'person.reactivated',
      entity: 'user',
      entityId: id,
      summary: `${person.name} ${suspend ? 'suspended' : 'reactivated'}`,
    });
  }
  return listPeople(tx, actor);
}

async function rolesIncludeOwner(tx: Tx, roles: { roleId: string }[]): Promise<boolean> {
  const ownerId = await ownerRoleId(tx);
  return roles.some((r) => r.roleId === ownerId);
}

export async function resetPassword(tx: Tx, actor: Actor, id: string, password: string): Promise<void> {
  assertCan(actor, 'admin:people');
  const people = await listPeople(tx, actor);
  const person = people.find((p) => p.id === id);
  if (!person) fail('not_found');
  if (person.isOwner && !actor.access.isOwner) fail('forbidden');
  await tx
    .update(t.users)
    .set({ passwordHash: await hashPassword(password), mustChangePassword: true, updatedAt: new Date() })
    .where(eq(t.users.id, id));
  await endAllSessions(tx, id);
  await audit(tx, actor, {
    action: 'person.password_reset',
    entity: 'user',
    entityId: id,
    summary: `${person.name}'s password was reset`,
  });
}

// ---------------------------------------------------------------- roles

export async function listRoles(tx: Tx, actor: Actor): Promise<RoleView[]> {
  if (!actor.access.isOwner) assertCan(actor, 'admin:people');
  const rows = await tx.select().from(t.roles).orderBy(asc(t.roles.createdAt));
  const counts = await tx
    .select({ roleId: t.roleAssignments.roleId, n: sql<number>`count(distinct ${t.roleAssignments.userId})::int` })
    .from(t.roleAssignments)
    .groupBy(t.roleAssignments.roleId);
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    permissions: (r.key === OWNER_ROLE_KEY ? ALL_PERMISSIONS : r.permissions) as Permission[],
    locked: r.key === OWNER_ROLE_KEY,
    holders: counts.find((c) => c.roleId === r.id)?.n ?? 0,
  }));
}

export async function createRole(tx: Tx, actor: Actor, body: z.infer<typeof roleBody>): Promise<RoleView[]> {
  assertCan(actor, 'admin:roles');
  const id = newId();
  await tx.insert(t.roles).values({
    id,
    companyId: actor.companyId,
    name: body.name,
    description: body.description ?? null,
    permissions: [...new Set(body.permissions)],
  });
  await audit(tx, actor, {
    action: 'role.created',
    entity: 'role',
    entityId: id,
    summary: `Role "${body.name}" created`,
    details: { permissions: body.permissions },
  });
  return listRoles(tx, actor);
}

export async function updateRole(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof rolePatchBody>,
): Promise<RoleView[]> {
  assertCan(actor, 'admin:roles');
  const [role] = await tx.select().from(t.roles).where(eq(t.roles.id, id));
  if (!role) fail('not_found');
  if (role.key === OWNER_ROLE_KEY) fail('owner_role_locked');
  await tx
    .update(t.roles)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.permissions !== undefined ? { permissions: [...new Set(body.permissions)] } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.roles.id, id));
  await audit(tx, actor, {
    action: 'role.changed',
    entity: 'role',
    entityId: id,
    summary: `Role "${role.name}" changed`,
    details: body.permissions ? { from: role.permissions, to: body.permissions } : {},
  });
  return listRoles(tx, actor);
}

export async function deleteRole(tx: Tx, actor: Actor, id: string): Promise<RoleView[]> {
  assertCan(actor, 'admin:roles');
  const [role] = await tx.select().from(t.roles).where(eq(t.roles.id, id));
  if (!role) fail('not_found');
  if (role.key === OWNER_ROLE_KEY) fail('owner_role_locked');
  const [held] = await tx
    .select({ id: t.roleAssignments.id })
    .from(t.roleAssignments)
    .where(eq(t.roleAssignments.roleId, id))
    .limit(1);
  if (held) fail('role_in_use');
  await tx.delete(t.roles).where(eq(t.roles.id, id));
  await audit(tx, actor, {
    action: 'role.deleted',
    entity: 'role',
    entityId: id,
    summary: `Role "${role.name}" removed`,
  });
  return listRoles(tx, actor);
}

export async function auditTrail(tx: Tx, actor: Actor, before?: string) {
  assertCan(actor, 'admin:audit');
  const rows = await tx
    .select()
    .from(t.auditLog)
    .where(before ? sql`${t.auditLog.at} < ${new Date(before)}` : undefined)
    .orderBy(sql`${t.auditLog.at} desc`)
    .limit(100);
  return rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actorName: r.actorName,
    action: r.action,
    entity: r.entity,
    entityId: r.entityId,
    summary: r.summary,
  }));
}

/** What an invitation email needs, for a person of this company. */
export async function invitationFor(tx: Tx, actor: Actor, userId: string) {
  assertCan(actor, 'admin:people');
  const [u] = await tx.select().from(t.users).where(eq(t.users.id, userId));
  if (!u || u.status !== 'active' || u.companyId !== actor.companyId) fail('not_found');
  const [c] = await tx.select({ name: t.companies.name }).from(t.companies).limit(1);
  return {
    userId: u.id,
    name: u.name,
    email: u.email,
    companyId: actor.companyId,
    companyName: c?.name ?? '',
    inviterName: actor.userName,
    brandColor: readSettings(actor.company.settings).brandColor,
  };
}
