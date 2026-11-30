import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import pg from 'pg';

/** Brings a database up to the latest schema. Safe to run again: done steps are skipped. */
export async function migrateDatabase(connectionString: string, folder?: string): Promise<void> {
  // Run from the server folder (npm scripts do), where the migrations live.
  const migrationsFolder = folder ?? path.resolve(process.cwd(), 'migrations');
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
}
