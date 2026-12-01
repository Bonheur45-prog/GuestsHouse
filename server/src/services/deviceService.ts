import { and, desc, eq, isNull } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';

export interface DeviceView {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Shared devices of the company (managers only). */
export async function listDevices(tx: Tx, actor: Actor): Promise<DeviceView[]> {
  assertCan(actor, 'admin:settings');
  const rows = await tx
    .select()
    .from(t.sharedDevices)
    .where(isNull(t.sharedDevices.revokedAt))
    .orderBy(desc(t.sharedDevices.createdAt));
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    createdAt: d.createdAt.toISOString(),
    lastUsedAt: d.lastUsedAt?.toISOString() ?? null,
  }));
}

export async function auditDeviceAdded(tx: Tx, actor: Actor, id: string, name: string): Promise<void> {
  await audit(tx, actor, {
    action: 'device.trusted',
    entity: 'device',
    entityId: id,
    summary: `Set up "${name}" for quick switching with a PIN`,
  });
}

export async function revokeDevice(tx: Tx, actor: Actor, id: string): Promise<DeviceView[]> {
  assertCan(actor, 'admin:settings');
  const [d] = await tx
    .select()
    .from(t.sharedDevices)
    .where(and(eq(t.sharedDevices.id, id), isNull(t.sharedDevices.revokedAt)));
  if (!d) fail('not_found');
  await tx.update(t.sharedDevices).set({ revokedAt: new Date() }).where(eq(t.sharedDevices.id, id));
  await audit(tx, actor, {
    action: 'device.revoked',
    entity: 'device',
    entityId: id,
    summary: `Stopped quick switching on "${d.name}"`,
  });
  return listDevices(tx, actor);
}
