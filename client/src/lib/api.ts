import { ERROR, IDEMPOTENCY_HEADER, newId, type ApiErrorBody, type ErrorCode, type OfflineAction } from '../contracts';
import { enqueue } from './outbox';

/**
 * THE ONLY WAY TO THE SERVER. Screens never call fetch.
 *
 * - The access token lives only in memory here. The refresh token is an HTTP-only cookie
 *   the app never sees.
 * - Every answer is `{ ok: true, data }` or `{ ok: false, error, code }`. Show `error` as it is.
 * - A write marked with an offline action is queued on the device when there is no
 *   connection, and the answer says `queued: true`. Say "Saved on this device", never "Saved".
 */

export const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? 'http://localhost:4000';

export type Ok<T> = { ok: true; data: T; queued?: false };
export type Queued = { ok: true; data: null; queued: true };
export type Failed = {
  ok: false;
  error: string;
  code: ErrorCode | 'offline' | 'timeout';
  fields?: Record<string, string>;
};
export type Result<T> = Ok<T> | Failed;
export type WriteResult<T> = Ok<T> | Queued | Failed;

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onRefreshed: ((view: unknown) => void) | null = null;
let onLoggedOut: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function hasAccessToken(): boolean {
  return accessToken !== null;
}

/** The session layer listens here, so a background refresh updates who is logged in. */
export function onSessionEvents(handlers: { refreshed: (view: unknown) => void; loggedOut: () => void }): void {
  onRefreshed = handlers.refreshed;
  onLoggedOut = handlers.loggedOut;
}

const OFFLINE: Failed = { ok: false, error: 'No connection. Check the internet and try again.', code: 'offline' };
/** The server was reached but did not answer in time: not the same as no connection. */
const TIMEOUT: Failed = {
  ok: false,
  error: 'The server is taking too long to answer. Try again in a moment.',
  code: 'timeout',
};
/** How long a request may take before the app gives up on it. */
const REQUEST_LIMIT_MS = 20_000;

class TimedOut extends Error {
  override name = 'TimedOut';
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError');
}

async function send(method: string, path: string, body: unknown, key: string | null): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (key) headers[IDEMPOTENCY_HEADER] = key;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_LIMIT_MS);
  try {
    return await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (error) {
    throw timedOut ? new TimedOut() : error;
  } finally {
    clearTimeout(timer);
  }
}

/** Swaps the refresh cookie for a new access token. One at a time, shared by all callers. */
export function refreshAccess(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          accessToken = null;
          onLoggedOut?.();
        }
        return false;
      }
      const view = (await res.json()) as { accessToken: string };
      accessToken = view.accessToken;
      onRefreshed?.(view);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

async function toResult<T>(res: Response): Promise<Result<T>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok) return { ok: true, data: body as T };
  const err = body as Partial<ApiErrorBody> | null;
  const code = (err?.code ?? 'server_error') as ErrorCode;
  return {
    ok: false,
    error: err?.error ?? ERROR.server_error.message,
    code,
    ...(err?.fields ? { fields: err.fields } : {}),
  };
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  key: string | null = null,
): Promise<Result<T>> {
  try {
    let res = await send(method, path, body, key);
    if (res.status === 401 && path !== '/api/auth/login') {
      if (await refreshAccess()) res = await send(method, path, body, key);
    }
    return await toResult<T>(res);
  } catch (error) {
    if (error instanceof TimedOut) return TIMEOUT;
    if (isNetworkError(error)) return OFFLINE;
    throw error;
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}, newKey()),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}, newKey()),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}, newKey()),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

export function newKey(): string {
  return `k${newId().replace(/-/g, '')}`;
}

/**
 * A write that may wait on the device when there is no connection. It is sent at once if
 * possible; with no connection it is queued with its key and sent later, in order.
 */
export async function write<T>(
  action: OfflineAction,
  label: string,
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown,
): Promise<WriteResult<T>> {
  const key = newKey();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await enqueue({ key, action, label, method, path, body });
    return { ok: true, data: null, queued: true };
  }
  const result = await request<T>(method, path, body, key);
  // Kept on the device and sent again with the same key: if the server did save it before
  // answering too late, it answers the replay with what it already saved.
  if (!result.ok && (result.code === 'offline' || result.code === 'timeout')) {
    await enqueue({ key, action, label, method, path, body });
    return { ok: true, data: null, queued: true };
  }
  return result;
}

/** For the outbox: sends one queued write exactly as it was first made. */
export function replay(method: string, path: string, body: unknown, key: string) {
  return request<unknown>(method, path, body, key);
}

/** Fetches a private picture with the login, for showing through a local address. */
export async function getPicture(path: string): Promise<Blob | null> {
  const attempt = () =>
    fetch(`${API_URL}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      credentials: 'include',
    });
  try {
    let res = await attempt();
    if (res.status === 401 && (await refreshAccess())) res = await attempt();
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

/** Sends a picture (already made smaller on this device). */
export async function sendPicture(path: string, blob: Blob): Promise<Result<{ photo: string }>> {
  const attempt = () =>
    fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: blob,
      credentials: 'include',
    });
  try {
    let res = await attempt();
    if (res.status === 401 && (await refreshAccess())) res = await attempt();
    return await toResult<{ photo: string }>(res);
  } catch {
    return OFFLINE;
  }
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * Downloads a file the server makes (a report as PDF or Excel) and saves it on the device.
 * Answers with the server's words when it refuses.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<string | null> {
  const attempt = () =>
    fetch(`${API_URL}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      credentials: 'include',
    });
  try {
    let res = await attempt();
    if (res.status === 401 && (await refreshAccess())) res = await attempt();
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return body?.error ?? 'The file could not be made. Try again.';
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return null;
  } catch {
    return 'No connection: reports need the server.';
  }
}
