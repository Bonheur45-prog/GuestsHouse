import type { RequestHandler } from 'express';
import { clientOrigins } from '../config/env';
import { AppError } from '../lib/errors';

/**
 * A request that changes something must come from one of our own apps. Browsers always
 * send Origin on such requests; a form on another site can not fake it.
 */
export const originCheck: RequestHandler = (req, _res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.headers.origin;
  if (origin && !clientOrigins().includes(origin)) return next(new AppError('origin_refused'));
  next();
};
