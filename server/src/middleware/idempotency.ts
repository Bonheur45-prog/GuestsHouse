import { createHash } from 'node:crypto';
import { IDEMPOTENCY_HEADER, IDEMPOTENCY_KEY_PATTERN } from '@gh/contracts';
import type { RequestHandler } from 'express';
import { and, eq } from 'drizzle-orm';
import { logger } from '../config/logger';
import { inCompany, t } from '../data';
import { AppError } from '../lib/errors';

/**
 * BUILD RULE: A WRITE CAN BE SENT TWICE SAFELY.
 *
 * A device that sends a write with an Idempotency-Key gets the first answer back if it
 * sends the same request again (a dropped connection, a queued offline action replayed).
 * The work is never done twice. The same key with a different request is refused.
 * Server errors (5xx) are not kept, so the request can be tried again.
 */
export const idempotency: RequestHandler = async (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const key = req.get(IDEMPOTENCY_HEADER);
  const companyId = req.auth?.companyId;
  const userId = req.auth?.userId;
  if (!key || !companyId || !userId) return next();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key))
    return next(new AppError('bad_request', { idempotencyKey: 'Not a valid key' }));

  const fingerprint = createHash('sha256')
    .update(`${req.method} ${req.originalUrl.split('?')[0]} ${JSON.stringify(req.body ?? null)}`)
    .digest('hex');

  try {
    const outcome = await inCompany(companyId, async (tx) => {
      const claimed = await tx
        .insert(t.idempotencyKeys)
        .values({ companyId, key, userId, fingerprint })
        .onConflictDoNothing()
        .returning({ key: t.idempotencyKeys.key });
      if (claimed.length) return { claimed: true as const };
      const [row] = await tx
        .select()
        .from(t.idempotencyKeys)
        .where(and(eq(t.idempotencyKeys.companyId, companyId), eq(t.idempotencyKeys.key, key)));
      return { claimed: false as const, row };
    });

    if (!outcome.claimed) {
      const row = outcome.row;
      if (!row || row.fingerprint !== fingerprint || row.userId !== userId)
        return next(new AppError('idempotency_reused'));
      if (row.statusCode === null) return next(new AppError('in_progress'));
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(row.statusCode).json(row.response);
      return;
    }

    // The answer is kept before it is sent, so a retry can never arrive before it is kept.
    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      const status = res.statusCode;
      inCompany(companyId, async (tx) => {
        const where = and(eq(t.idempotencyKeys.companyId, companyId), eq(t.idempotencyKeys.key, key));
        if (status >= 500) await tx.delete(t.idempotencyKeys).where(where);
        else
          await tx
            .update(t.idempotencyKeys)
            .set({ statusCode: status, response: body ?? null })
            .where(where);
      })
        .catch((error: unknown) => logger.error({ err: error }, 'Could not keep the idempotent answer'))
        .finally(() => send(body));
      return res;
    };
    next();
  } catch (error) {
    next(error);
  }
};
