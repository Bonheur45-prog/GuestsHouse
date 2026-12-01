import { newId } from '@gh/contracts';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { asPlatform, PLATFORM_REASON, t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { startSession, type IssuedSession } from './authService';
import { dummyVerify, hashPassword, verifyPassword } from './passwords';
import { hashToken, newRefreshToken } from './tokens';

export const DEVICE_COOKIE = 'gh_device';
export const DEVICE_DAYS = 365;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/**
 * Quick switching on a shared device (a front desk tablet). A manager sets the device up
 * once; after that, staff who have set a PIN pick their name and type it. A PIN alone is
 * never enough: it works only together with the device's own secret cookie, and five wrong
 * tries lock that person's PIN for 15 minutes.
 */
export async function trustDevice(
  tx: Tx,
  companyId: string,
  userId: string,
  name: string,
): Promise<{ id: string; token: string }> {
  const token = newRefreshToken();
  const id = newId();
  await tx.insert(t.sharedDevices).values({ id, companyId, name, tokenHash: hashToken(token), createdBy: userId });
  return { id, token };
}

async function deviceOf(token: string | undefined) {
  if (!token) return null;
  return asPlatform(PLATFORM_REASON.login, async (tx) => {
    const [d] = await tx
      .select()
      .from(t.sharedDevices)
      .where(and(eq(t.sharedDevices.tokenHash, hashToken(token)), isNull(t.sharedDevices.revokedAt)));
    if (!d) return null;
    const [c] = await tx
      .select({ name: t.companies.name, status: t.companies.status })
      .from(t.companies)
      .where(eq(t.companies.id, d.companyId));
    return c && c.status !== 'suspended' ? { ...d, companyName: c.name } : null;
  });
}

/** Who can switch in on this device: active people of its company who set a PIN. */
export async function devicePeople(token: string | undefined) {
  const d = await deviceOf(token);
  if (!d) fail('device_unknown');
  const people = await asPlatform(PLATFORM_REASON.login, (tx) =>
    tx
      .select({ id: t.users.id, name: t.users.name, hasPhoto: isNotNull(t.users.photoKey) })
      .from(t.users)
      .where(and(eq(t.users.companyId, d.companyId), eq(t.users.status, 'active'), isNotNull(t.users.pinHash)))
      .orderBy(t.users.name),
  );
  return { deviceName: d.name, companyName: d.companyName, people };
}

export async function pinLogin(
  token: string | undefined,
  userId: string,
  pin: string,
  userAgent: string | null,
): Promise<IssuedSession> {
  const d = await deviceOf(token);
  if (!d) fail('device_unknown');
  const user = await asPlatform(PLATFORM_REASON.login, async (tx) => {
    const [u] = await tx
      .select()
      .from(t.users)
      .where(and(eq(t.users.id, userId), eq(t.users.companyId, d.companyId)))
      .for('update');
    if (!u || u.status !== 'active' || !u.pinHash) {
      await dummyVerify(pin);
      return 'wrong' as const;
    }
    if (u.pinLockedUntil && u.pinLockedUntil > new Date()) return 'locked' as const;
    if (!(await verifyPassword(u.pinHash, pin))) {
      const failures = u.pinFailures + 1;
      await tx
        .update(t.users)
        .set(
          failures >= MAX_FAILURES
            ? { pinFailures: 0, pinLockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }
            : { pinFailures: failures },
        )
        .where(eq(t.users.id, u.id));
      return failures >= MAX_FAILURES ? ('locked' as const) : ('wrong' as const);
    }
    await tx
      .update(t.users)
      .set({ pinFailures: 0, pinLockedUntil: null, lastLoginAt: new Date() })
      .where(eq(t.users.id, u.id));
    await tx.update(t.sharedDevices).set({ lastUsedAt: new Date() }).where(eq(t.sharedDevices.id, d.id));
    return u;
  });
  // The failure counts must be saved, so the refusal is raised after the transaction.
  if (user === 'locked') fail('pin_locked');
  if (user === 'wrong') fail('pin_wrong');
  return startSession(user.id, user.companyId, false, userAgent);
}

/** Sets or removes one's own PIN; the password confirms it is really them. */
export async function setPin(userId: string, currentPassword: string, pin: string | null): Promise<void> {
  const hash = pin ? await hashPassword(pin) : null;
  await asPlatform(PLATFORM_REASON.session, async (tx) => {
    const [u] = await tx.select().from(t.users).where(eq(t.users.id, userId));
    if (!u || !(await verifyPassword(u.passwordHash, currentPassword)))
      fail('bad_request', { currentPassword: 'That is not your current password' });
    await tx
      .update(t.users)
      .set({ pinHash: hash, pinFailures: 0, pinLockedUntil: null, updatedAt: new Date() })
      .where(eq(t.users.id, userId));
  });
}
