import pg from 'pg';
import { migrateDatabase } from '../../src/data/migrate';

/**
 * Makes a fresh throwaway database for the test run, and a login with no special rights
 * (row-level security does not apply to superusers, so the app must not be one).
 */
export const TEST_DB = 'gh_test';
export const TEST_ROLE = 'gh_test_app';
export const TEST_ROLE_PASSWORD = 'gh_test_app_pw';

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

export default async function setup(): Promise<void> {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL server where databases can be created');
  const client = new pg.Client({ connectionString: admin });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${TEST_DB}`);
  const role = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [TEST_ROLE]);
  if (!role.rowCount) await client.query(`CREATE ROLE ${TEST_ROLE} LOGIN PASSWORD '${TEST_ROLE_PASSWORD}'`);
  await client.end();

  const dbUrl = withDatabase(admin, TEST_DB);
  await migrateDatabase(dbUrl);
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  await db.query(`GRANT USAGE ON SCHEMA public TO ${TEST_ROLE}`);
  await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${TEST_ROLE}`);
  await db.end();
}

/** A superuser query on the test database, for checks that must see past row-level security. */
export async function adminQuery<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.TEST_ADMIN_DB_URL });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}
