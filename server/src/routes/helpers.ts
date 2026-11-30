import { calendarDay, id } from '@gh/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { inCompany, type Tx } from '../data';
import { parse } from '../lib/validate';
import { actorOf } from '../middleware/requirePermission';
import type { Actor } from '../services/actor';

/** Runs a service inside the caller's company, with the caller as the actor. */
export function work<T>(req: Request, fn: (tx: Tx, actor: Actor) => Promise<T>): Promise<T> {
  const actor = actorOf(req);
  return inCompany(actor.companyId, (tx) => fn(tx, actor));
}

/** Reads and checks one value from the query string. */
export function query<S extends z.ZodType>(req: Request, name: string, schema: S): z.infer<S> {
  return parse(z.object({ [name]: schema }), { [name]: req.query[name] })[name] as z.infer<S>;
}

export const qId = (req: Request, name = 'propertyId') => query(req, name, id);
export const qDay = (req: Request, name: string) => query(req, name, calendarDay);
export const qOptionalDay = (req: Request, name: string) => query(req, name, calendarDay.optional());
export const pId = (req: Request, name = 'id') => parse(z.object({ v: id }), { v: req.params[name] }).v;
