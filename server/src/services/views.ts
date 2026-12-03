import {
  isAmenity,
  type BuildingView,
  type PropertySettings,
  type PropertyView,
  type RoomTypeView,
  type RoomView,
  type WingView,
} from '../contracts';
import type { t } from '../data';

/** Turns database rows into the shapes in the contracts. Nothing else shapes a response. */

type Row<T extends { $inferSelect: unknown }> = T['$inferSelect'];
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** A short token that changes whenever the picture changes (part of its storage key), or null. */
export function photoToken(key: string | null | undefined): string | null {
  if (!key) return null;
  return key.slice(key.lastIndexOf('-') + 1, key.lastIndexOf('.'));
}

export function roomView(r: Row<typeof t.rooms>): RoomView {
  return {
    id: r.id,
    propertyId: r.propertyId,
    buildingId: r.buildingId,
    wingId: r.wingId,
    roomTypeId: r.roomTypeId,
    number: r.number,
    floor: r.floor,
    status: r.status as RoomView['status'],
    notes: r.notes,
    photo: photoToken(r.photoKey),
    amenities: r.amenities.filter(isAmenity),
    archivedAt: iso(r.archivedAt),
  };
}

export function roomTypeView(r: Row<typeof t.roomTypes>): RoomTypeView {
  return {
    id: r.id,
    propertyId: r.propertyId,
    name: r.name,
    nightlyRate: r.nightlyRate,
    maxGuests: r.maxGuests,
    description: r.description,
    photo: photoToken(r.photoKey),
    amenities: r.amenities.filter(isAmenity),
    archivedAt: iso(r.archivedAt),
  };
}

export function buildingView(b: Row<typeof t.buildings>): BuildingView {
  return { id: b.id, propertyId: b.propertyId, name: b.name, sortOrder: b.sortOrder, archivedAt: iso(b.archivedAt) };
}

export function wingView(w: Row<typeof t.wings>): WingView {
  return { id: w.id, buildingId: w.buildingId, name: w.name, archivedAt: iso(w.archivedAt) };
}

export function propertyView(
  p: Row<typeof t.properties>,
  parts: { buildings: BuildingView[]; wings: WingView[]; roomTypes: RoomTypeView[]; rooms: RoomView[] },
): PropertyView {
  return {
    id: p.id,
    name: p.name,
    address: p.address,
    phone: p.phone,
    settings: (p.settings ?? {}) as PropertySettings,
    archivedAt: iso(p.archivedAt),
    ...parts,
  };
}

export { iso };
