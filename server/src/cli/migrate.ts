import { env } from '../config/env';
import { logger } from '../config/logger';
import { migrateDatabase } from '../data/migrate';

/**
 * npm run db:migrate — brings the database up to date, as MIGRATION_DATABASE_URL's login
 * (the tables' owner) when it is set, else as DATABASE_URL's.
 */
try {
  await migrateDatabase(env().MIGRATION_DATABASE_URL ?? env().DATABASE_URL);
  logger.info('Database is up to date.');
} catch (error) {
  logger.error({ err: error }, 'Migration failed');
  process.exitCode = 1;
}
