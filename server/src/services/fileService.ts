import { can, canSomewhere, type Permission } from '../contracts';
import { eq } from 'drizzle-orm';
import { logger } from '../config/logger';
import { t, type Tx } from '../data';
import { AppError, fail } from '../lib/errors';
import { detectImage, MAX_PICTURE_BYTES, newKey, storage, type FileKind } from '../storage/storage';
import type { Actor } from './actor';
import { audit } from './audit';

/**
 * Pictures attached to records: room types, rooms, guests (portrait and ID document),
 * menu items and people. One picture per record; a new one replaces the old.
 *
 * Order (so a failure half-way never leaves a record pointing at a missing file):
 * save the new file, then the record, then remove the old file.
 */

interface Target {
  /** Who may add or change the picture. */
  write: (actor: Actor, propertyId: string | null) => boolean;
  /** Who may see it. */
  read: (actor: Actor, propertyId: string | null) => boolean;
  /** Finds the record: its current key and property. */
  find: (tx: Tx, id: string) => Promise<{ key: string | null; propertyId: string | null } | null>;
  save: (tx: Tx, id: string, key: string | null) => Promise<void>;
}

const anyone = (a: Actor) => a.access.modules.length > 0;
const at = (p: Permission) => (a: Actor, propertyId: string | null) =>
  propertyId ? can(a.access, p, propertyId) : canSomewhere(a.access, p);

const TARGETS: Record<FileKind, Target> = {
  // A guest's signature under the house rules: its id is the stay's id.
  signature: {
    write: at('frontdesk:checkin'),
    read: at('frontdesk:view'),
    find: async (tx, id) => {
      const [st] = await tx
        .select({ key: t.stays.signatureKey, propertyId: t.stays.propertyId })
        .from(t.stays)
        .where(eq(t.stays.id, id));
      return st ?? null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.stays).set({ signatureKey: key, updatedAt: new Date() }).where(eq(t.stays.id, id))),
  },
  // The company's logo: its id is the company's own id.
  logo: {
    write: (a) => can(a.access, 'admin:settings'),
    read: anyone,
    find: async (tx, id) => {
      const [c] = await tx.select({ key: t.companies.logoKey }).from(t.companies).where(eq(t.companies.id, id));
      return c ? { key: c.key, propertyId: null } : null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.companies).set({ logoKey: key, updatedAt: new Date() }).where(eq(t.companies.id, id))),
  },
  lost: {
    write: at('housekeeping:lost_found'),
    read: at('housekeeping:lost_found'),
    find: async (tx, id) => {
      const [l] = await tx
        .select({ key: t.lostItems.photoKey, propertyId: t.lostItems.propertyId })
        .from(t.lostItems)
        .where(eq(t.lostItems.id, id));
      return l ?? null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.lostItems).set({ photoKey: key }).where(eq(t.lostItems.id, id))),
  },
  job: {
    write: (a, p) => at('maintenance:report')(a, p) || at('maintenance:work')(a, p) || at('maintenance:manage')(a, p),
    read: (a, p) => at('maintenance:report')(a, p) || at('maintenance:work')(a, p) || at('maintenance:manage')(a, p),
    find: async (tx, id) => {
      const [j] = await tx
        .select({ key: t.maintenanceJobs.photoKey, propertyId: t.maintenanceJobs.propertyId })
        .from(t.maintenanceJobs)
        .where(eq(t.maintenanceJobs.id, id));
      return j ?? null;
    },
    save: async (tx, id, key) =>
      void (await tx
        .update(t.maintenanceJobs)
        .set({ photoKey: key, updatedAt: new Date() })
        .where(eq(t.maintenanceJobs.id, id))),
  },
  'room-type': {
    write: at('admin:properties'),
    read: anyone,
    find: async (tx, id) => {
      const [r] = await tx
        .select({ key: t.roomTypes.photoKey, propertyId: t.roomTypes.propertyId })
        .from(t.roomTypes)
        .where(eq(t.roomTypes.id, id));
      return r ?? null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.roomTypes).set({ photoKey: key }).where(eq(t.roomTypes.id, id))),
  },
  room: {
    write: at('admin:properties'),
    read: anyone,
    find: async (tx, id) => {
      const [r] = await tx
        .select({ key: t.rooms.photoKey, propertyId: t.rooms.propertyId })
        .from(t.rooms)
        .where(eq(t.rooms.id, id));
      return r ?? null;
    },
    save: async (tx, id, key) => void (await tx.update(t.rooms).set({ photoKey: key }).where(eq(t.rooms.id, id))),
  },
  'guest-photo': {
    write: at('frontdesk:guests'),
    read: at('frontdesk:view'),
    find: async (tx, id) => {
      const [g] = await tx.select({ key: t.guests.photoKey }).from(t.guests).where(eq(t.guests.id, id));
      return g ? { key: g.key, propertyId: null } : null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.guests).set({ photoKey: key, updatedAt: new Date() }).where(eq(t.guests.id, id))),
  },
  'guest-id': {
    write: at('frontdesk:guest_id'),
    read: at('frontdesk:guest_id'),
    find: async (tx, id) => {
      const [g] = await tx.select({ key: t.guests.idPhotoKey }).from(t.guests).where(eq(t.guests.id, id));
      return g ? { key: g.key, propertyId: null } : null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.guests).set({ idPhotoKey: key, updatedAt: new Date() }).where(eq(t.guests.id, id))),
  },
  'menu-item': {
    write: at('restaurant:menu'),
    read: anyone,
    find: async (tx, id) => {
      const [m] = await tx.select({ key: t.menuItems.photoKey }).from(t.menuItems).where(eq(t.menuItems.id, id));
      return m ? { key: m.key, propertyId: null } : null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.menuItems).set({ photoKey: key }).where(eq(t.menuItems.id, id))),
  },
  person: {
    write: (a, _p) => canSomewhere(a.access, 'admin:people'),
    read: anyone,
    find: async (tx, id) => {
      const [u] = await tx.select({ key: t.users.photoKey }).from(t.users).where(eq(t.users.id, id));
      return u ? { key: u.key, propertyId: null } : null;
    },
    save: async (tx, id, key) =>
      void (await tx.update(t.users).set({ photoKey: key, updatedAt: new Date() }).where(eq(t.users.id, id))),
  },
};

/** Checked before the body is read: may this person add pictures of this kind at all? */
export function mayUploadKind(actor: Actor, kind: FileKind, selfId: string | null, id: string): boolean {
  if (kind === 'person' && selfId === id) return true;
  return TARGETS[kind].write(actor, null);
}

export async function savePicture(tx: Tx, actor: Actor, kind: FileKind, id: string, bytes: Buffer): Promise<string> {
  const target = TARGETS[kind];
  const found = await target.find(tx, id);
  if (!found) fail('not_found');
  const self = kind === 'person' && id === actor.userId;
  if (!self && !target.write(actor, found.propertyId)) fail('forbidden');
  if (bytes.length > MAX_PICTURE_BYTES)
    throw new AppError('bad_request', { file: 'The picture is too large (3 MB at most)' });
  const type = detectImage(bytes);
  if (!type) throw new AppError('bad_request', { file: 'Send a JPEG, PNG or WebP picture' });
  const key = newKey(actor.companyId, kind, id, type.ext);
  await storage().put(key, bytes, type.contentType);
  await target.save(tx, id, key);
  if (kind === 'guest-id')
    await audit(tx, actor, {
      action: 'guest.id_photo',
      entity: 'guest',
      entityId: id,
      summary: 'ID document picture added',
    });
  if (found.key) {
    const old = found.key;
    // The record no longer points at it, so a failure here only leaves an unused file.
    storage()
      .remove(old)
      .catch((error: unknown) => logger.warn({ err: error }, 'Old picture not removed'));
  }
  return key;
}

export async function removePicture(tx: Tx, actor: Actor, kind: FileKind, id: string): Promise<void> {
  const target = TARGETS[kind];
  const found = await target.find(tx, id);
  if (!found) fail('not_found');
  const self = kind === 'person' && id === actor.userId;
  if (!self && !target.write(actor, found.propertyId)) fail('forbidden');
  await target.save(tx, id, null);
  if (found.key)
    storage()
      .remove(found.key)
      .catch((error: unknown) => logger.warn({ err: error }, 'Picture not removed'));
}

export async function readPicture(tx: Tx, actor: Actor, kind: FileKind, id: string) {
  const target = TARGETS[kind];
  const found = await target.find(tx, id);
  if (!found?.key) fail('not_found');
  if (!target.read(actor, found.propertyId)) fail('forbidden');
  // A key always sits inside the company's own folder; anything else is refused.
  if (!found.key.startsWith(`companies/${actor.companyId}/`)) fail('not_found');
  const file = await storage().get(found.key);
  if (!file) fail('not_found');
  return file;
}
