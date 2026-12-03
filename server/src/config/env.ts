import { z } from 'zod';

/**
 * Every setting the server reads from its environment. Secrets live only here (in the
 * environment), never in the repository. `.env.example` lists the names.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /**
   * Optional: the login that owns the tables, used only by `npm run db:migrate`. On Neon this
   * is the project's own role (neondb_owner); the app itself must use a login made with SQL,
   * because Neon's own roles skip row-level security.
   */
  MIGRATION_DATABASE_URL: z.string().min(1).optional(),
  /** Signs access tokens. At least 32 random characters. */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  /** Client addresses allowed to call the API, separated by commas. */
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  /** False only for local development over plain http. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** How many connections the server keeps open to the database. */
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),
  /** Cloudflare R2. Without all four, files are kept in STORAGE_DIR on this server. */
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  STORAGE_DIR: z.string().default('storage-data'),
  /** Brevo (email). Without a key, emails are recorded but not sent. */
  BREVO_API_KEY: z.string().optional(),
  MAIL_FROM_EMAIL: z.string().default('no-reply@guestshouse.app'),
  MAIL_FROM_NAME: z.string().default('GuestsHouse'),
  /**
   * Encrypts each company's payment keys (MTN MoMo) in the database: 32 random bytes in
   * base64 (`openssl rand -base64 32`). Without it, MoMo can not be set up on this server.
   */
  SECRETS_KEY: z.string().optional(),
  /** MTN MoMo's addresses: the free sandbox, and the live one MTN gives after approval. */
  MOMO_SANDBOX_URL: z.string().url().default('https://sandbox.momodeveloper.mtn.com'),
  MOMO_PRODUCTION_URL: z.string().url().default('https://proxy.momoapi.mtn.com'),
  /** The app's address, for links in emails. */
  APP_URL: z.string().default('http://localhost:5173'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`The server's settings are not valid:\n${problems}`);
  }
  cached = parsed.data;
  return cached;
}

export function clientOrigins(): string[] {
  return env()
    .CLIENT_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

/** For tests only: read the environment again. */
export function resetEnvForTests(): void {
  cached = null;
}
