import type { Request, RequestHandler } from 'express';
import { verifyAccessToken, type AccessClaims } from '../auth/tokens';
import { AppError, fail } from '../lib/errors';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AccessClaims;
  }
}

/** Every route mounted below this line in app.ts needs a valid access token. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const claims = token ? await verifyAccessToken(token) : null;
  if (!claims) return next(new AppError('not_logged_in'));
  req.auth = claims;
  next();
};

export function authOf(req: Request): AccessClaims {
  if (!req.auth) fail('not_logged_in');
  return req.auth;
}
