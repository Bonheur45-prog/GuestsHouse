import type { Module } from './modules';
import { moduleOf, type Permission } from './permissions';
import type { AccessView } from './views';

/**
 * The permission rules, shared by the server (which enforces them) and the app (which only
 * uses them to decide what to show). A permission counts only if its module is on.
 */

export interface HeldRole {
  permissions: readonly string[];
  /** null: held on every property. */
  propertyId: string | null;
}

export function buildAccess(modules: readonly Module[], held: readonly HeldRole[], isOwner: boolean): AccessView {
  const everywhere = new Set<Permission>();
  const byProperty: Record<string, Set<Permission>> = {};
  for (const role of held) {
    for (const p of role.permissions as Permission[]) {
      if (role.propertyId === null) everywhere.add(p);
      else (byProperty[role.propertyId] ??= new Set()).add(p);
    }
  }
  return {
    isOwner,
    modules: [...modules],
    everywhere: [...everywhere],
    byProperty: Object.fromEntries(Object.entries(byProperty).map(([k, v]) => [k, [...v]])),
  };
}

/**
 * May this person do this? With a property: held everywhere or at that property.
 * Without one: held everywhere (a company-wide action).
 */
export function can(
  access: AccessView | null | undefined,
  permission: Permission,
  propertyId?: string | null,
): boolean {
  if (!access) return false;
  if (!access.modules.includes(moduleOf(permission))) return false;
  if (access.everywhere.includes(permission)) return true;
  if (propertyId) return access.byProperty[propertyId]?.includes(permission) ?? false;
  return false;
}

/** Held at one property or more (for showing a menu entry or letting a list route in). */
export function canSomewhere(access: AccessView | null | undefined, permission: Permission): boolean {
  if (!access) return false;
  if (!access.modules.includes(moduleOf(permission))) return false;
  if (access.everywhere.includes(permission)) return true;
  return Object.values(access.byProperty).some((ps) => ps.includes(permission));
}

/** The properties, out of `all`, where this person holds the permission. */
export function propertiesWith(
  access: AccessView | null | undefined,
  permission: Permission,
  all: readonly string[],
): string[] {
  return all.filter((id) => can(access, permission, id));
}
