import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { closeDatabase } from './data';
import { startOwnerReports } from './mail/ownerReports';
import { startBillingTimer } from './services/billingService';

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
