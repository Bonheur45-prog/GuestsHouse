import { ERROR, type ApiErrorBody, type ErrorCode } from '@gh/contracts';
import type { ErrorRequestHandler, Response } from 'express';
import { logger } from '../config/logger';
import { AppError } from '../lib/errors';

/** Unique and exclusion rules in the database, each turned into a message for people. */
const CONSTRAINT_CODES: Record<string, ErrorCode> = {
  stays_no_overlap: 'room_taken',
  rooms_property_number: 'room_number_taken',
  shifts_one_open: 'shift_already_open',
  users_email_unique: 'email_taken',
  charges_one_per_night: 'conflict',
  day_closes_unique: 'day_closed',
};

export function sendError(res: Response, code: ErrorCode, fields?: Record<string, string>, message?: string): void {
  const body: ApiErrorBody = { error: message ?? ERROR[code].message, code };
  if (fields) body.fields = fields;
  res.status(ERROR[code].status).json(body);
}

interface PgError {
  code?: string;
  constraint?: string;
}

function findPgError(error: unknown): PgError | null {
  let current: unknown = error;
  for (let i = 0; i < 4 && current; i += 1) {
    const e = current as PgError & { cause?: unknown };
    if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e;
    current = e.cause;
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (res.headersSent) return;
  if (error instanceof AppError) return sendError(res, error.code, error.fields, error.message);
  if (error?.type === 'entity.parse.failed') return sendError(res, 'bad_request');
  if (error?.type === 'entity.too.large') return sendError(res, 'bad_request', undefined, 'That is too large to send.');
  const pg = findPgError(error);
  if (pg) {
    if ((pg.code === '23505' || pg.code === '23P01') && pg.constraint && CONSTRAINT_CODES[pg.constraint]) {
      return sendError(res, CONSTRAINT_CODES[pg.constraint]!);
    }
    // The same id sent twice (a repeated offline request): someone already saved it.
    if (pg.code === '23505' && pg.constraint?.endsWith('_pkey')) return sendError(res, 'conflict');
    if (pg.code === '40001' || pg.code === '40P01') return sendError(res, 'conflict');
    // A property or room of another company (see 0017_property_guard.sql): it does not exist here.
    if (pg.code === 'GH404') return sendError(res, 'not_found');
  }
  logger.error({ err: error, method: req.method, path: req.path }, 'Request failed');
  sendError(res, 'server_error');
};
