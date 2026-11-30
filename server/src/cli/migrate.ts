import { env } from '../config/env';
import { logger } from '../config/logger';
import { migrateDatabase } from '../data/migrate';

/** npm run db:migrate — brings the database in DATABASE_URL up to date. */
try {
  await migrateDatabase(env().DATABASE_URL);
  logger.info('Database is up to date.');
} catch (error) {
  logger.error({ err: error }, 'Migration failed');
  process.exitCode = 1;
}
