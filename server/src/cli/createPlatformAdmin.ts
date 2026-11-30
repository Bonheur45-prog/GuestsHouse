import { newId } from '@gh/contracts';
import { sql } from 'drizzle-orm';
import { parseArgs } from 'node:util';
import { hashPassword } from '../auth/passwords';
import { asPlatform, closeDatabase, PLATFORM_REASON, t } from '../data';

/**
 * npm run admin:create -- --name "Your Name" --email you@example.com
 * Creates the Platform Super Admin. The password is read from PLATFORM_ADMIN_PASSWORD so it
 * never appears in the shell history.
 */
const { values } = parseArgs({ options: { name: { type: 'string' }, email: { type: 'string' } } });
const password = process.env.PLATFORM_ADMIN_PASSWORD;
if (!values.name || !values.email || !password || password.length < 12) {
  console.error(
    'Usage: PLATFORM_ADMIN_PASSWORD=... npm run admin:create -- --name "Name" --email you@example.com (password at least 12 characters)',
  );
  process.exit(1);
}
const email = values.email.toLowerCase();
const hash = await hashPassword(password);
await asPlatform(PLATFORM_REASON.cli, async (tx) => {
  const existing = await tx
    .select({ id: t.users.id })
    .from(t.users)
    .where(sql`lower(${t.users.email}) = ${email}`);
  if (existing.length) throw new Error('A user with this email already exists');
  await tx
    .insert(t.users)
    .values({ id: newId(), companyId: null, name: values.name!, email, passwordHash: hash, isPlatformAdmin: true });
});
console.log(`Platform Super Admin ${email} created.`);
await closeDatabase();
