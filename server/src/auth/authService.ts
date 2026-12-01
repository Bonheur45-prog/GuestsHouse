import { photoToken } from '../services/views';
import {
  DEFAULT_ROLES,
  newId,
  OPTIONAL_MODULES,
  OWNER_ROLE_KEY,
  readPreferences,
  readSettings,
  TRIAL_DAYS,
  type SessionView,
  type UserPreferences,
} from '@gh/contracts';
import type { z } from 'zod';
import type { loginBody, registerBody } from '@gh/contracts';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { asPlatform, inCompany, PLATFORM_REASON, t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { loadActor, loadSupportActor } from '../access/accessService';
import { audit } from '../services/audit';
import { dummyVerify, hashPassword, verifyPassword } from './passwords';
import { hashToken, newRefreshToken, REFRESH_TOKEN_DAYS, signAccessToken } from './tokens';

/** How long an old refresh token still works after it was replaced (two tabs at once). */
const ROTATION_GRACE_MS = 30_000;

export interface IssuedSession {
  view: SessionView;
  /** The new refresh token for the cookie; null when the cookie should be left as it is. */
  refreshToken: string | null;
}

function refreshExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_DAYS * 86_400_000);
}

/** A new company with its owner, its starting roles and its first property. */
export async function register(body: z.infer<typeof registerBody>, userAgent: string | null): Promise<IssuedSession> {
  const passwordHash = await hashPassword(body.password);
  const created = await asPlatform(PLATFORM_REASON.register, async (tx) => {
    const [taken] = await tx
      .select({ id: t.users.id })
      .from(t.users)
      .where(sql`lower(${t.users.email}) = ${body.email.toLowerCase()}`);
    if (taken) fail('email_taken');

    const companyId = newId();
    const userId = newId();
    await tx.insert(t.companies).values({
      id: companyId,
      name: body.companyName,
      status: 'trial',
      plan: 'trial',
      // The trial includes every module, so a new owner can try everything.
      planModules: [...OPTIONAL_MODULES],
      // Tax stays off until the owner turns it on and fills in their tax details.
      disabledModules: ['tax'],
      settings: readSettings({}),
      trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000),
    });
    const roleIds: Record<string, string> = {};
    for (const role of DEFAULT_ROLES) {
      const id = newId();
      roleIds[role.key] = id;
      await tx.insert(t.roles).values({
        id,
        companyId,
        key: role.key,
        name: role.name,
        description: role.description,
        permissions: [...role.permissions],
      });
    }
    const propertyId = newId();
    await tx.insert(t.properties).values({ id: propertyId, companyId, name: body.propertyName });
    await tx.insert(t.buildings).values({ id: newId(), companyId, propertyId, name: 'Main building' });
    await tx
      .insert(t.ratePlans)
      .values({ id: newId(), companyId, propertyId, name: 'Standard rate', breakfastIncluded: true, isDefault: true });
    await tx.insert(t.users).values({
      id: userId,
      companyId,
      name: body.ownerName,
      email: body.email.toLowerCase(),
      phone: body.phone ?? null,
      passwordHash,
    });
    await tx.insert(t.roleAssignments).values({
      id: newId(),
      companyId,
      userId,
      roleId: roleIds[OWNER_ROLE_KEY]!,
      propertyId: null,
    });
    await audit(
      tx,
      { userId, userName: body.ownerName, companyId },
      {
        action: 'company.created',
        entity: 'company',
        entityId: companyId,
        summary: `Company "${body.companyName}" was created`,
      },
    );
    return { userId, companyId };
  });
  return startSession(created.userId, created.companyId, false, userAgent);
}

export async function login(body: z.infer<typeof loginBody>, userAgent: string | null): Promise<IssuedSession> {
  const found = await asPlatform(PLATFORM_REASON.login, async (tx) => {
    const [user] = await tx
      .select()
      .from(t.users)
      .where(sql`lower(${t.users.email}) = ${body.email.toLowerCase()}`);
    if (!user) {
      await dummyVerify(body.password);
      return null;
    }
    if (!(await verifyPassword(user.passwordHash, body.password))) return null;
    // The reason is shown only to someone who typed the right password.
    if (user.status !== 'active') fail('account_suspended');
    if (user.companyId) {
      const [company] = await tx
        .select({ status: t.companies.status })
        .from(t.companies)
        .where(eq(t.companies.id, user.companyId));
      if (company?.status === 'suspended') fail('company_suspended');
    }
    await tx.update(t.users).set({ lastLoginAt: new Date() }).where(eq(t.users.id, user.id));
    return user;
  });
  if (!found) fail('login_failed');
  return startSession(found.id, found.companyId, found.isPlatformAdmin, userAgent);
}

export async function startSession(
  userId: string,
  companyId: string | null,
  isPlatformAdmin: boolean,
  userAgent: string | null,
): Promise<IssuedSession> {
  const refreshToken = newRefreshToken();
  const sessionId = newId();
  await asPlatform(PLATFORM_REASON.session, async (tx) => {
    await tx.insert(t.sessions).values({
      id: sessionId,
      userId,
      companyId,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshExpiry(),
      userAgent: userAgent?.slice(0, 300) ?? null,
      lastUsedAt: new Date(),
    });
  });
  const view = await sessionView(userId, companyId, sessionId, isPlatformAdmin);
  return { view, refreshToken };
}

/** Swaps a refresh token for a new one and a new access token. */
export async function refresh(refreshToken: string): Promise<IssuedSession> {
  const hash = hashToken(refreshToken);
  const next = newRefreshToken();
  const session = await asPlatform(PLATFORM_REASON.session, async (tx) => {
    const [row] = await tx
      .select({ session: t.sessions, user: t.users })
      .from(t.sessions)
      .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
      .where(
        and(
          or(
            eq(t.sessions.tokenHash, hash),
            and(
              eq(t.sessions.previousTokenHash, hash),
              gt(t.sessions.rotatedAt, new Date(Date.now() - ROTATION_GRACE_MS)),
            ),
          ),
          isNull(t.sessions.revokedAt),
          gt(t.sessions.expiresAt, new Date()),
        ),
      )
      .for('update');
    if (!row) fail('not_logged_in');
    if (row.user.status !== 'active') fail('account_suspended');
    if (row.user.companyId) {
      const [company] = await tx
        .select({ status: t.companies.status })
        .from(t.companies)
        .where(eq(t.companies.id, row.user.companyId));
      if (company?.status === 'suspended') fail('company_suspended');
    }
    const usedOld = row.session.tokenHash !== hash;
    if (!usedOld) {
      await tx
        .update(t.sessions)
        .set({
          previousTokenHash: hash,
          tokenHash: hashToken(next),
          rotatedAt: new Date(),
          expiresAt: refreshExpiry(),
          lastUsedAt: new Date(),
        })
        .where(eq(t.sessions.id, row.session.id));
    }
    return { row, usedOld };
  });
  const { row, usedOld } = session;
  const view = await sessionView(row.user.id, row.user.companyId, row.session.id, row.user.isPlatformAdmin);
  // A tab that raced another one gets an access token, and the cookie the other tab
  // already received stays as it is.
  return { view, refreshToken: usedOld ? null : next };
}

export async function logout(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  await asPlatform(PLATFORM_REASON.session, (tx) =>
    tx
      .update(t.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(t.sessions.tokenHash, hashToken(refreshToken))),
  );
}

/** Ends every login of one person, for example when they are suspended. */
export async function endAllSessions(tx: Tx, userId: string): Promise<void> {
  await tx
    .update(t.sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(t.sessions.userId, userId), isNull(t.sessions.revokedAt)));
}

export async function sessionView(
  userId: string,
  companyId: string | null,
  sessionId: string,
  isPlatformAdmin: boolean,
  /** A support look: read-only, until then. */
  supportUntil?: Date,
): Promise<SessionView> {
  const accessToken = supportUntil
    ? await signAccessToken(
        { userId, companyId, sessionId, isPlatformAdmin, support: true },
        (supportUntil.getTime() - Date.now()) / 60_000,
      )
    : await signAccessToken({ userId, companyId, sessionId, isPlatformAdmin });
  // The admin's own account is not in the company, so it is read in the platform scope.
  const supportUser = supportUntil
    ? await asPlatform(
        PLATFORM_REASON.support,
        async (tx) => (await tx.select().from(t.users).where(eq(t.users.id, userId)))[0],
      )
    : undefined;
  if (!companyId) {
    const user = await asPlatform(PLATFORM_REASON.session, async (tx) => {
      const [u] = await tx.select().from(t.users).where(eq(t.users.id, userId));
      return u;
    });
    if (!user) fail('not_logged_in');
    return {
      accessToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
        mustChangePassword: user.mustChangePassword,
        preferences: readPreferences(user.preferences),
        hasPhoto: Boolean(user.photoKey),
        hasPin: Boolean(user.pinHash),
      },
      company: null,
      access: null,
      properties: [],
      serverTime: new Date().toISOString(),
    };
  }
  return inCompany(companyId, async (tx) => {
    const actor = supportUntil ? await loadSupportActor(tx, userId, companyId) : await loadActor(tx, userId, companyId);
    const [user] = supportUntil ? [supportUser] : await tx.select().from(t.users).where(eq(t.users.id, userId));
    if (!user) fail('not_logged_in');
    const [company] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
    const props = await tx
      .select({ id: t.properties.id, name: t.properties.name, settings: t.properties.settings })
      .from(t.properties)
      .where(isNull(t.properties.archivedAt))
      .orderBy(t.properties.createdAt);
    const visible =
      actor.access.isOwner || actor.access.everywhere.length > 0
        ? props
        : props.filter((p) => (actor.access.byProperty[p.id]?.length ?? 0) > 0);
    return {
      accessToken,
      user: {
        id: user!.id,
        name: user!.name,
        email: user!.email,
        isPlatformAdmin: user!.isPlatformAdmin,
        mustChangePassword: user!.mustChangePassword,
        preferences: readPreferences(user!.preferences),
        hasPhoto: Boolean(user!.photoKey),
        hasPin: Boolean(user!.pinHash),
      },
      company: {
        id: company!.id,
        name: company!.name,
        status: company!.status as 'trial' | 'active' | 'suspended',
        currency: company!.currency,
        timezone: company!.timezone,
        trialEndsAt: company!.trialEndsAt?.toISOString() ?? null,
        settings: readSettings(company!.settings),
        planModules: actor.company.planModules,
        disabledModules: actor.company.disabledModules,
        billing: actor.billing,
        logo: photoToken(company!.logoKey),
      },
      access: actor.access,
      support: supportUntil ? { until: supportUntil.toISOString() } : null,
      properties: visible.map((p) => ({
        id: p.id,
        name: p.name,
        settings: (p.settings ?? {}) as Record<string, never>,
      })),
      serverTime: new Date().toISOString(),
    };
  });
}

export async function changePassword(userId: string, current: string, next: string): Promise<void> {
  const hash = await hashPassword(next);
  await asPlatform(PLATFORM_REASON.session, async (tx) => {
    const [user] = await tx.select().from(t.users).where(eq(t.users.id, userId));
    if (!user || !(await verifyPassword(user.passwordHash, current))) {
      fail('bad_request', { currentPassword: 'That is not your current password' });
    }
    await tx
      .update(t.users)
      .set({ passwordHash: hash, mustChangePassword: false, updatedAt: new Date() })
      .where(eq(t.users.id, userId));
  });
}

export async function updatePreferences(userId: string, patch: Partial<UserPreferences>): Promise<UserPreferences> {
  return asPlatform(PLATFORM_REASON.session, async (tx) => {
    const [user] = await tx.select({ preferences: t.users.preferences }).from(t.users).where(eq(t.users.id, userId));
    if (!user) fail('not_logged_in');
    const next = readPreferences({ ...readPreferences(user.preferences), ...patch });
    await tx.update(t.users).set({ preferences: next, updatedAt: new Date() }).where(eq(t.users.id, userId));
    return next;
  });
}
