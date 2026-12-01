import { newId } from '@gh/contracts';
import { eq } from 'drizzle-orm';
import { t, type Tx } from '../data';

/**
 * The platform's own activity log: what GuestsHouse's admins (or its timers) did. Append-only.
 * Runs inside an `asPlatform` transaction. Never put a token, a password or a whole record here.
 */
export async function platformLog(
  tx: Tx,
  adminId: string | null,
  action: string,
  summary: string,
  companyId: string | null = null,
  details?: unknown,
): Promise<void> {
  let byName = 'GuestsHouse (automatic)';
  if (adminId) {
    const [u] = await tx.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, adminId));
    byName = u?.name ?? 'Platform admin';
  }
  await tx.insert(t.platformAudit).values({
    id: newId(),
    byUserId: adminId,
    byName,
    action,
    companyId,
    summary: summary.slice(0, 500),
    details: details ?? null,
  });
}
