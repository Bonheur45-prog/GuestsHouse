import { newId } from '@gh/contracts';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { asPlatform, inCompany, PLATFORM_REASON, t } from '../data';
import { hashPassword } from '../auth/passwords';
import { hashToken, newRefreshToken } from '../auth/tokens';
import { endAllSessions } from '../auth/authService';
import { fail } from '../lib/errors';
import { mailer, type Mail, type SendResult } from './mailer';
import { branded, invitation, passwordReset } from './messages';

export const INVITE_DAYS = 7;
export const RESET_MINUTES = 60;

/** Sends one email and writes what happened to the email log (never the body or a link). */
export async function sendAndLog(
  companyId: string | null,
  kind: string,
  mail: Mail,
  extra: { userId?: string; day?: string; ref?: string } = {},
): Promise<SendResult> {
  const result = await mailer().send(mail);
  const row = {
    id: newId(),
    companyId,
    kind,
    toAddress: mail.to,
    subject: mail.subject,
    status: result.ok ? 'sent' : 'notSetUp' in result && result.notSetUp ? 'not_set_up' : 'failed',
    error: result.ok ? null : result.error.slice(0, 300),
    userId: extra.userId ?? null,
    day: extra.day ?? null,
    ref: extra.ref ?? null,
  };
  try {
    if (companyId) await inCompany(companyId, (tx) => tx.insert(t.emailLog).values(row));
    else await asPlatform(PLATFORM_REASON.email, (tx) => tx.insert(t.emailLog).values(row));
  } catch (e) {
    logger.error({ err: e, kind }, 'Could not record an email');
  }
  if (!result.ok) logger.warn({ kind, error: result.error }, 'Email not sent');
  return result;
}

async function makeToken(userId: string, kind: 'invite' | 'reset', ttlMs: number): Promise<string> {
  const token = newRefreshToken();
  await asPlatform(PLATFORM_REASON.email, async (tx) => {
    // A new link replaces older unused links of the same kind.
    await tx
      .update(t.userTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(t.userTokens.userId, userId), eq(t.userTokens.kind, kind), isNull(t.userTokens.usedAt)));
    await tx.insert(t.userTokens).values({
      id: newId(),
      userId,
      kind,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + ttlMs),
    });
  });
  return token;
}

const link = (path: string, token: string) =>
  `${env().APP_URL.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;

/** Invites a person to choose their own password. */
export async function sendInvitation(p: {
  userId: string;
  name: string;
  email: string;
  companyId: string;
  companyName: string;
  inviterName: string;
  brandColor?: string | null;
}): Promise<SendResult> {
  const token = await makeToken(p.userId, 'invite', INVITE_DAYS * 86_400_000);
  const m = branded(
    invitation({
      name: p.name,
      companyName: p.companyName,
      inviterName: p.inviterName,
      link: link('/welcome', token),
      days: INVITE_DAYS,
    }),
    p.brandColor,
  );
  return sendAndLog(p.companyId, 'invitation', { to: p.email, toName: p.name, ...m });
}

/**
 * "Forgot password". Says nothing about whether the address has an account: the route
 * answers first and calls this afterwards.
 */
export async function forgotPassword(email: string): Promise<void> {
  const user = await asPlatform(PLATFORM_REASON.email, async (tx) => {
    const [u] = await tx.select().from(t.users).where(eq(t.users.email, email.toLowerCase()));
    return u && u.status === 'active' ? u : null;
  });
  if (!user) return;
  const token = await makeToken(user.id, 'reset', RESET_MINUTES * 60_000);
  const m = passwordReset({ name: user.name, link: link('/reset', token), minutes: RESET_MINUTES });
  await sendAndLog(user.companyId, 'password_reset', { to: user.email, toName: user.name, ...m });
}

/** Uses a link from an email to set a password. Every bad link gets the same answer. */
export async function useLink(token: string, password: string): Promise<{ email: string }> {
  const hash = await hashPassword(password);
  return asPlatform(PLATFORM_REASON.email, async (tx) => {
    const [row] = await tx
      .select()
      .from(t.userTokens)
      .where(
        and(
          eq(t.userTokens.tokenHash, hashToken(token)),
          isNull(t.userTokens.usedAt),
          gt(t.userTokens.expiresAt, new Date()),
        ),
      )
      .for('update');
    if (!row) fail('link_invalid');
    const [user] = await tx.select().from(t.users).where(eq(t.users.id, row.userId));
    if (!user || user.status !== 'active') fail('link_invalid');
    await tx.update(t.userTokens).set({ usedAt: new Date() }).where(eq(t.userTokens.id, row.id));
    await tx
      .update(t.users)
      .set({ passwordHash: hash, mustChangePassword: false, updatedAt: new Date() })
      .where(eq(t.users.id, user.id));
    // A new password ends every session that used the old one.
    await endAllSessions(tx, user.id);
    return { email: user.email };
  });
}
