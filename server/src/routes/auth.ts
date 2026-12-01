import {
  changePasswordBody,
  forgotBody,
  linkBody,
  loginBody,
  pinLoginBody,
  registerBody,
  setPinBody,
  userPreferencesPatchSchema,
} from '@gh/contracts';
import { Router, type Request, type Response } from 'express';
import { env } from '../config/env';
import {
  changePassword,
  login,
  logout,
  refresh,
  register,
  sessionView,
  updatePreferences,
  type IssuedSession,
} from '../auth/authService';
import { REFRESH_TOKEN_DAYS } from '../auth/tokens';
import { logger } from '../config/logger';
import { forgotPassword, useLink } from '../mail/flows';
import { AppError } from '../lib/errors';
import { parse } from '../lib/validate';
import { DEVICE_COOKIE, DEVICE_DAYS, devicePeople, pinLogin, setPin } from '../auth/quickSwitch';
import { authLimit, loginEmailLimit } from '../middleware/rateLimits';
import { anyUser } from '../middleware/requirePermission';
import { authOf } from '../middleware/requireAuth';

export const REFRESH_COOKIE = 'gh_refresh';

function setRefreshCookie(res: Response, token: string): void {
  const secure = env().COOKIE_SECURE;
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure,
    // The app and the API may live on different sites, so the cookie must travel across.
    sameSite: secure ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_DAYS * 86_400_000,
  });
}

function reply(res: Response, issued: IssuedSession): void {
  if (issued.refreshToken) setRefreshCookie(res, issued.refreshToken);
  res.json(issued.view);
}

function deviceCookieOf(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[DEVICE_COOKIE];
  return typeof value === 'string' ? value : undefined;
}

/** Marks this browser as a shared device; the cookie only travels to /api/auth. */
export function setDeviceCookie(res: Response, token: string): void {
  const secure = env().COOKIE_SECURE;
  res.cookie(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: DEVICE_DAYS * 86_400_000,
  });
}

function cookieOf(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length < 200 ? value : undefined;
}

/** Public: sign-up, login, refresh, logout. The public list is closed: add nothing here. */
export function publicAuthRouter(): Router {
  const router = Router();
  router.post('/register', authLimit, async (req, res) => {
    const body = parse(registerBody, req.body);
    reply(res, await register(body, req.get('user-agent') ?? null));
  });
  router.post('/login', authLimit, loginEmailLimit, async (req, res) => {
    const body = parse(loginBody, req.body);
    reply(res, await login(body, req.get('user-agent') ?? null));
  });
  // Forgotten password: the same answer whether or not the address has an account, given
  // before any work is done, so the reply never tells who is a user.
  router.post('/forgot', authLimit, loginEmailLimit, (req, res) => {
    const body = parse(forgotBody, req.body);
    res.json({ ok: true });
    setImmediate(() => {
      forgotPassword(body.email).catch((err: unknown) => logger.error({ err: String(err) }, 'forgot password failed'));
    });
  });
  // A link from an invitation or a reset email: choose a password. Every bad link answers alike.
  router.post('/link', authLimit, async (req, res) => {
    const body = parse(linkBody, req.body);
    await useLink(body.token, body.password);
    res.json({ ok: true });
  });
  router.post('/refresh', async (req, res) => {
    const token = cookieOf(req);
    if (!token) throw new AppError('not_logged_in');
    reply(res, await refresh(token));
  });
  // Quick switching on a shared device: who can switch in, then their PIN.
  router.get('/device', async (req, res) => {
    res.json(await devicePeople(deviceCookieOf(req)));
  });
  router.post('/pin', authLimit, async (req, res) => {
    const body = parse(pinLoginBody, req.body);
    reply(res, await pinLogin(deviceCookieOf(req), body.userId, body.pin, req.get('user-agent') ?? null));
  });
  router.post('/logout', async (req, res) => {
    await logout(cookieOf(req));
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    res.json({ ok: true });
  });
  return router;
}

/** Behind login: things a person does to their own account. */
export function meRouter(): Router {
  const router = Router();
  router.get('/session', anyUser(), async (req, res) => {
    const auth = authOf(req);
    const supportUntil = auth.support && auth.expiresAt ? new Date(auth.expiresAt * 1000) : undefined;
    res.json(await sessionView(auth.userId, auth.companyId, auth.sessionId, auth.isPlatformAdmin, supportUntil));
  });
  router.patch('/preferences', anyUser(), async (req, res) => {
    const body = parse(userPreferencesPatchSchema, req.body);
    res.json(await updatePreferences(authOf(req).userId, body));
  });
  router.put('/pin', anyUser(), async (req, res) => {
    const body = parse(setPinBody, req.body);
    await setPin(authOf(req).userId, body.currentPassword, body.pin);
    res.json({ ok: true });
  });
  router.post('/password', anyUser(), async (req, res) => {
    const body = parse(changePasswordBody, req.body);
    await changePassword(authOf(req).userId, body.currentPassword, body.newPassword);
    res.json({ ok: true });
  });
  return router;
}
