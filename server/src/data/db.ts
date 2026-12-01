import { drizzle, type NodePgDatabase, type NodePgTransaction } from 'drizzle-orm/node-postgres';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { env } from '../config/env';
import * as schema from './schema';

/**
 * THE ONLY WAY TO THE DATABASE.
 *
 * Every piece of work runs inside one of two doors, each a transaction:
 *
 *   inCompany(companyId, tx => ...)   company data. The database's row-level security
 *                                     shows and accepts only this company's rows.
 *   asPlatform(reason, tx => ...)     the few named jobs that must cross companies
 *                                     (login, sessions, the Super Admin). Each has a reason
 *                                     from PLATFORM_REASON, so a search finds every one.
 *
 * Outside a door the database shows no company data at all. The pool is never exported:
 * ESLint stops any file outside src/data from importing `pg` or this pool directly.
 */

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = NodePgTransaction<Schema, ExtractTablesWithRelations<Schema>>;

export const PLATFORM_REASON = {
  /** Finding a user by email at login, before the company is known. */
  login: 'login',
  /** Checking a refresh token and its session. */
  session: 'session',
  /** Creating a new company and its owner at sign-up. */
  register: 'register',
  /** The Platform Super Admin's own screens. */
  superAdmin: 'super_admin',
  /** Commands run by hand on the server (create the Super Admin, seed the demo). */
  cli: 'cli',
  /** Single-use email links (invitation, forgotten password) and the scheduled owner reports. */
  email: 'email',
  /** Billing: invoices issued on time, and how to pay shown to a company's owner. */
  billing: 'billing',
  /** Read-only support access that a company's owner allowed. */
  support: 'support',
} as const;
export type PlatformReason = (typeof PLATFORM_REASON)[keyof typeof PLATFORM_REASON];

let pool: pg.Pool | null = null;
let database: Db | null = null;

function db(): Db {
  if (database) return database;
  pool = new pg.Pool({ connectionString: env().DATABASE_URL, max: env().DATABASE_POOL_SIZE });
  pool.on('error', () => {
    // An idle connection dropped (for example the database restarted). The pool replaces it.
  });
  database = drizzle(pool, { schema });
  return database;
}

/**
 * The walls between companies are row-level security. A superuser, or a login with BYPASSRLS
 * (directly or through a role it belongs to, as Neon's own roles do), would see every company.
 * The server refuses to start with such a login.
 */
export async function assertRowSecurityApplies(): Promise<void> {
  const { rows } = await db().execute<{ login: string; unsafe: boolean }>(sql`
    select current_user as login,
      exists (
        select 1 from pg_roles r
        where (r.rolsuper or r.rolbypassrls) and pg_has_role(current_user, r.oid, 'MEMBER')
      ) as unsafe`);
  const row = rows[0];
  if (row?.unsafe)
    throw new Error(
      `The database login "${row.login}" skips row-level security (a superuser or BYPASSRLS), so every company could see every other. ` +
        'Set DATABASE_URL to a login made with SQL that has neither (see docs/run-on-your-pc.md, "Using Neon").',
    );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class TenancyError extends Error {
  override name = 'TenancyError';
}

export async function inCompany<T>(companyId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  if (typeof companyId !== 'string' || !UUID.test(companyId)) {
    throw new TenancyError('inCompany needs a real company id');
  }
  return db().transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.company_id', ${companyId}, true), set_config('app.scope', 'company', true)`,
    );
    return work(tx);
  });
}

export async function asPlatform<T>(reason: PlatformReason, work: (tx: Tx) => Promise<T>): Promise<T> {
  if (!Object.values(PLATFORM_REASON).includes(reason)) {
    throw new TenancyError('asPlatform needs a known reason');
  }
  return db().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.scope', 'platform', true), set_config('app.company_id', '', true)`);
    return work(tx);
  });
}

/** Checks the database answers. Used by /api/health. Reads no company data. */
export async function databaseIsUp(): Promise<boolean> {
  try {
    await db().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  database = null;
}
