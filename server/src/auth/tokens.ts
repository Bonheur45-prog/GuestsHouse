import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env';

/**
 * Two kinds of token:
 *   - the access token: short (15 minutes), signed, kept only in the app's memory;
 *   - the refresh token: long (30 days), random, kept in an HTTP-only cookie. Only its
 *     SHA-256 is stored, and it is replaced every time it is used.
 */

export const ACCESS_TOKEN_MINUTES = 15;
export const REFRESH_TOKEN_DAYS = 30;

export interface AccessClaims {
  userId: string;
  companyId: string | null;
  sessionId: string;
  isPlatformAdmin: boolean;
  /** A platform admin looking at a company, read-only, with the owner's leave. */
  support?: boolean;
  /** When the token ends (seconds since 1970), as read from it. */
  expiresAt?: number;
}

function key(): Uint8Array {
  return new TextEncoder().encode(env().JWT_SECRET);
}

export async function signAccessToken(claims: AccessClaims, minutes = ACCESS_TOKEN_MINUTES): Promise<string> {
  return new SignJWT({
    cid: claims.companyId,
    sid: claims.sessionId,
    pa: claims.isPlatformAdmin,
    ...(claims.support ? { sup: true } : {}),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime(`${Math.max(1, Math.floor(minutes))}m`)
    .setAudience('guestshouse')
    .sign(key());
}

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'], audience: 'guestshouse' });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
    return {
      userId: payload.sub,
      companyId: typeof payload.cid === 'string' ? payload.cid : null,
      sessionId: payload.sid,
      isPlatformAdmin: payload.pa === true,
      ...(payload.sup === true ? { support: true } : {}),
      ...(typeof payload.exp === 'number' ? { expiresAt: payload.exp } : {}),
    };
  } catch {
    return null;
  }
}

export function newRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
