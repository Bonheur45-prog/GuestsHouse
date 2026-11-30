import type { AccessView, Module, Permission } from '@gh/contracts';
import { can } from '@gh/contracts';
import { fail } from '../lib/errors';

/** Who is doing something, worked out once per request by the access check. */
export interface Actor {
  userId: string;
  userName: string;
  companyId: string;
  access: AccessView;
  company: {
    name: string;
    timezone: string;
    currency: string;
    settings: unknown;
    planModules: Module[];
    disabledModules: Module[];
  };
}

/** Refuses unless the actor holds the permission at this property (or everywhere). */
export function assertCan(actor: Actor, permission: Permission, propertyId?: string | null): void {
  if (!can(actor.access, permission, propertyId)) fail('forbidden');
}
