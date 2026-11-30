import { can, newId, type GuestView, type IdType } from '@gh/contracts';
import type { guestBody, guestPatchBody } from '@gh/contracts';
import type { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';

type GuestRow = typeof t.guests.$inferSelect;

/** A guest as this person may see them. ID numbers need their own permission. */
export function guestView(actor: Actor, g: GuestRow, extra?: { stays?: number; lastStay?: string | null }): GuestView {
  const mayId =
    can(actor.access, 'frontdesk:guest_id') ||
    Object.values(actor.access.byProperty).some((p) => p.includes('frontdesk:guest_id'));
  return {
    id: g.id,
    fullName: g.fullName,
    phone: g.phone,
    email: g.email,
    idType: (g.idType as IdType | null) ?? null,
    idNumber: mayId ? g.idNumber : null,
    idNumberHidden: !mayId && Boolean(g.idNumber),
    nationality: g.nationality,
    notes: g.notes,
    ...(extra ?? {}),
  };
}

/** Finds an existing guest or saves a new one, inside a check-in or reservation. */
export async function guestForStay(
  tx: Tx,
  actor: Actor,
  input: { guestId?: string | undefined; guest?: z.infer<typeof guestBody> | undefined },
): Promise<GuestRow> {
  if (input.guestId) {
    const [g] = await tx.select().from(t.guests).where(eq(t.guests.id, input.guestId));
    if (!g) fail('not_found');
    // Fill in details given at the desk that were missing before.
    if (input.guest) {
      const patch: Partial<GuestRow> = {};
      if (input.guest.idNumber && !g.idNumber)
        Object.assign(patch, { idNumber: input.guest.idNumber, idType: input.guest.idType ?? 'national_id' });
      if (input.guest.phone && !g.phone) patch.phone = input.guest.phone;
      if (Object.keys(patch).length) {
        const [updated] = await tx
          .update(t.guests)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(t.guests.id, g.id))
          .returning();
        return updated!;
      }
    }
    return g;
  }
  if (!input.guest) fail('bad_request', { guest: 'Choose a guest or enter their details' });
  const g = input.guest;
  const id = g.id ?? newId();
  // A repeated offline request with the same guest id gets the guest saved the first time.
  const [existing] = await tx.select().from(t.guests).where(eq(t.guests.id, id));
  if (existing) return existing;
  const [created] = await tx
    .insert(t.guests)
    .values({
      id,
      companyId: actor.companyId,
      fullName: g.fullName,
      phone: g.phone || null,
      email: g.email || null,
      idType: g.idNumber ? (g.idType ?? 'national_id') : null,
      idNumber: g.idNumber || null,
      nationality: g.nationality || null,
      notes: g.notes || null,
    })
    .returning();
  return created!;
}

export async function searchGuests(tx: Tx, actor: Actor, q: string): Promise<GuestView[]> {
  const term = q.trim().slice(0, 60);
  const where = term
    ? or(
        ilike(t.guests.fullName, `%${term.replace(/[%_]/g, '')}%`),
        ilike(t.guests.phone, `%${term.replace(/[^0-9+]/g, '')}%`),
      )
    : undefined;
  const rows = await tx.select().from(t.guests).where(where).orderBy(desc(t.guests.updatedAt)).limit(30);
  const stats = rows.length
    ? await tx
        .select({
          guestId: t.stays.guestId,
          count: sql<number>`count(*)::int`,
          last: sql<string>`max(${t.stays.arrival})::text`,
        })
        .from(t.stays)
        .where(
          inArray(
            t.stays.guestId,
            rows.map((r) => r.id),
          ),
        )
        .groupBy(t.stays.guestId)
    : [];
  const byGuest = new Map(stats.map((s) => [s.guestId, s]));
  return rows.map((g) =>
    guestView(actor, g, { stays: byGuest.get(g.id)?.count ?? 0, lastStay: byGuest.get(g.id)?.last ?? null }),
  );
}

export async function getGuest(tx: Tx, actor: Actor, id: string) {
  const [g] = await tx.select().from(t.guests).where(eq(t.guests.id, id));
  if (!g) fail('not_found');
  const stays = await tx
    .select({
      id: t.stays.id,
      arrival: t.stays.arrival,
      departure: t.stays.departure,
      status: t.stays.status,
      roomNumber: t.rooms.number,
      propertyId: t.stays.propertyId,
      nightlyRate: t.stays.nightlyRate,
    })
    .from(t.stays)
    .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
    .where(eq(t.stays.guestId, id))
    .orderBy(desc(t.stays.arrival));
  return { guest: guestView(actor, g, { stays: stays.length, lastStay: stays[0]?.arrival ?? null }), stays };
}

export async function updateGuest(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof guestPatchBody>,
): Promise<GuestView> {
  assertCan(actor, 'frontdesk:guests');
  const [g] = await tx.select().from(t.guests).where(eq(t.guests.id, id));
  if (!g) fail('not_found');
  if (body.idNumber !== undefined) {
    // Changing an ID number needs the right to see it.
    const mayId = guestView(actor, g).idNumberHidden === false;
    if (!mayId) fail('forbidden');
  }
  const [updated] = await tx
    .update(t.guests)
    .set({
      ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
      ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
      ...(body.email !== undefined ? { email: body.email || null } : {}),
      ...(body.idType !== undefined ? { idType: body.idType } : {}),
      ...(body.idNumber !== undefined ? { idNumber: body.idNumber || null } : {}),
      ...(body.nationality !== undefined ? { nationality: body.nationality || null } : {}),
      ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(t.guests.id, id)))
    .returning();
  return guestView(actor, updated!);
}
