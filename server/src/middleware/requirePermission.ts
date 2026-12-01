import { canSomewhere, moduleOf, type Permission } from '@gh/contracts';
import type { Request, RequestHandler } from 'express';
import { inCompany } from '../data';
import { loadActor, loadSupportActor } from '../access/accessService';
import { AppError, fail } from '../lib/errors';
import type { Actor } from '../services/actor';
import { authOf } from './requireAuth';

declare module 'express-serve-static-core' {
  interface Request {
    actor?: Actor;
  }
}

/**
 * THE ONE ACCESS CHECK. Every route below the login line starts with exactly one of:
 *
 *   requirePermission('frontdesk:checkin')   the module is on and the permission is held
 *                                             somewhere. A route about one property then
 *                                             calls assertCan(actor, permission, propertyId)
 *                                             once it knows the property.
 *   anyCompanyUser()                          any logged-in person of a company
 *   anyUser()                                 any logged-in person (their own session only)
 *   requirePlatformAdmin()                    the Platform Super Admin only
 *
 * test/routeGuards.test.ts fails if a route has none. No handler checks a role itself.
 */

const ACCESS_CHECK = Symbol.for('gh.accessCheck');

function accessCheck(handler: RequestHandler): RequestHandler {
  Object.defineProperty(handler, ACCESS_CHECK, { value: true });
  return handler;
}

export function isAccessCheck(handler: unknown): boolean {
  return typeof handler === 'function' && ACCESS_CHECK in handler;
}

async function loadFor(req: Request): Promise<Actor> {
  if (req.actor) return req.actor;
  const auth = authOf(req);
  if (!auth.companyId) fail('forbidden');
  const actor = await inCompany(auth.companyId, (tx) =>
    auth.support ? loadSupportActor(tx, auth.userId, auth.companyId!) : loadActor(tx, auth.userId, auth.companyId!),
  );
  req.actor = actor;
  if (actor.support && !READS.has(req.method)) fail('support_read_only');
  if (!READS.has(req.method) && actor.billing.state === 'locked' && !req.originalUrl.startsWith('/api/billing'))
    fail('subscription_ended');
  return actor;
}

/** Requests that only read. A company that is read-only until it pays may still send these. */
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requirePermission(permission: Permission): RequestHandler {
  return accessCheck(async (req, _res, next) => {
    try {
      const actor = await loadFor(req);
      if (!actor.access.modules.includes(moduleOf(permission))) return next(new AppError('module_off'));
      if (!canSomewhere(actor.access, permission)) return next(new AppError('forbidden'));
      next();
    } catch (error) {
      next(error);
    }
  });
}

export function anyCompanyUser(): RequestHandler {
  return accessCheck(async (req, _res, next) => {
    try {
      await loadFor(req);
      next();
    } catch (error) {
      next(error);
    }
  });
}

/** Any logged-in person, with or without a company (their own account and session only). */
export function anyUser(): RequestHandler {
  return accessCheck((req, _res, next) => {
    const auth = authOf(req);
    // Support looks; it never changes the account it looks from.
    if (auth.support && !READS.has(req.method)) return next(new AppError('support_read_only'));
    next();
  });
}

export function requirePlatformAdmin(): RequestHandler {
  return accessCheck((req, _res, next) => {
    const auth = authOf(req);
    if (!auth.isPlatformAdmin || auth.companyId) return next(new AppError('forbidden'));
    next();
  });
}

export function actorOf(req: Request): Actor {
  if (!req.actor) fail('forbidden');
  return req.actor;
}
