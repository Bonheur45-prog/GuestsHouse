import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/data/schema/index.ts',
  out: './migrations',
  // Only `drizzle-kit generate` uses this file, and it needs no database.
});
