import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { assertRowSecurityApplies, closeDatabase } from './data';
import { startOwnerReports } from './mail/ownerReports';
import { startBillingTimer } from './services/billingService';

// Refuse to start with a database login that would let companies see each other.
try {
  await assertRowSecurityApplies();
} catch (err) {
  logger.fatal({ err: String(err) }, 'Not starting');
  process.exit(1);
}

const app = createApp();
const server = app.listen(env().PORT, () => logger.info(`API listening on port ${env().PORT}`));
const stopReports = startOwnerReports();
const stopBilling = startBillingTimer();

function stop(signal: string) {
  logger.info(`${signal}: shutting down`);
  stopReports();
  stopBilling();
  server.close(() => {
    void closeDatabase().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
