import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { clientOrigins } from './config/env';
import { databaseIsUp } from './data';
import { errorHandler, sendError } from './middleware/errorHandler';
import { idempotency } from './middleware/idempotency';
import { originCheck } from './middleware/originCheck';
import { apiLimit } from './middleware/rateLimits';
import { requireAuth } from './middleware/requireAuth';
import { meRouter, publicAuthRouter } from './routes/auth';
import { companyRouters } from './routes';
import { platformRouter } from './routes/platform';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: clientOrigins(), credentials: true }));
  app.use(compression());
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());
  app.use('/api', apiLimit, originCheck);

  // ---- PUBLIC. This list is closed: health and auth only. ----
  app.get('/api/health', async (_req, res) => {
    const db = await databaseIsUp();
    res.status(db ? 200 : 503).json({ ok: db, time: new Date().toISOString() });
  });
  app.use('/api/auth', publicAuthRouter());

  // ---- EVERYTHING BELOW NEEDS A LOGIN, and every route has its own access check. ----
  app.use('/api', requireAuth, idempotency);
  app.use('/api/me', meRouter());
  for (const [path, router] of companyRouters()) app.use(`/api/${path}`, router);
  app.use('/api/platform', platformRouter());

  app.use('/api', (_req, res) => sendError(res, 'not_found'));
  app.use(errorHandler);
  return app;
}
