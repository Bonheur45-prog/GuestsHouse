import { z } from 'zod';

/**
 * Every setting the server reads from its environment. Secrets live only here (in the
 * environment), never in the repository. `.env.example` lists the names.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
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
