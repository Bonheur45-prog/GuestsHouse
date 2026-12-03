import { rateLimit } from 'express-rate-limit';
import { sendError } from './errorHandler';

const handler = (_req: unknown, res: Parameters<typeof sendError>[0]) => sendError(res, 'too_many_attempts');
const skip = () => process.env.NODE_ENV === 'test';

/**
 * Login and sign-up: a few tries per address and per email, then a pause. Per address it is
 * 60, because a guesthouse's staff share one internet address and log in at every change of
 * shift; guessing one account's password is stopped by the per-email limit (10).
 */
export const authLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler,
  skip,
});

export const loginEmailLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  keyGenerator: (req) =>
    `email:${String((req.body as { email?: unknown })?.email ?? '')
      .toLowerCase()
      .slice(0, 200)}`,
  standardHeaders: false,
  legacyHeaders: false,
  handler,
  skip,
});

/** Everything else: generous, only to stop runaway clients. */
export const apiLimit = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler,
  skip,
});
