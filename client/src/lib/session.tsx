import { can, canSomewhere, type Permission, type SessionView } from '@gh/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, hasAccessToken, onSessionEvents, refreshAccess, replay, setAccessToken, type Result } from './api';
import { clearCache, setCacheScope } from './cache';
import { flush, items, setOutboxOwner, subscribe, type OutboxItem } from './outbox';

/**
 * Who is logged in, and the connection. The only place that knows about tokens.
 *
 * With no connection at start, the app opens with the last session this device saw, for
 * at most the company's `offlineMaxHours` since it last reached the server. Writes then go
 * to the outbox until the connection returns.
 */

const SAVED = 'gh:session';

type SavedSession = { view: Omit<SessionView, 'accessToken'>; onlineAt: string };

export type SessionState =
  | { status: 'starting' }
  | { status: 'out'; reason?: string }
  | { status: 'in'; view: SessionView; offline: boolean; onlineAt: string };

interface SessionApi {
  state: SessionState;
  login(email: string, password: string): Promise<Result<SessionView>>;
  /** On a shared device: switch in with a PIN. */
  pinLogin(userId: string, pin: string): Promise<Result<SessionView>>;
  register(body: object): Promise<Result<SessionView>>;
  logout(force?: boolean): Promise<{ ok: boolean; waiting: number }>;
  reload(): Promise<void>;
  online: boolean;
  outbox: OutboxItem[];
  syncNow(): Promise<void>;
  propertyId: string | null;
  setPropertyId(id: string): void;
  /** Platform admin: look at a company read-only (the view comes from the platform). */
  enterSupport(view: SessionView): void;
  /** Back to the platform admin's own session. */
  leaveSupport(): Promise<void>;
}

const Ctx = createContext<SessionApi | null>(null);

function save(view: SessionView): void {
  const { accessToken: _drop, ...rest } = view;
  const saved: SavedSession = { view: rest, onlineAt: new Date().toISOString() };
  try {
    localStorage.setItem(SAVED, JSON.stringify(saved));
  } catch {
    // Nothing more to do: the app still works online.
  }
}

function readSaved(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SAVED);
    return raw ? (JSON.parse(raw) as SavedSession) : null;
  } catch {
    return null;
  }
}

function scopeOf(view: Pick<SessionView, 'user' | 'company'>): string {
  return `${view.company?.id ?? 'platform'}:${view.user.id}`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'starting' });
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [propertyId, setPropertyIdState] = useState<string | null>(null);
  const started = useRef(false);

  const adopt = useCallback((view: SessionView, offline = false, onlineAt = new Date().toISOString()) => {
    if (view.accessToken) setAccessToken(view.accessToken);
    setCacheScope(scopeOf(view));
    setOutboxOwner(scopeOf(view));
    // A support look is never kept on the device.
    if (!offline && !view.support) save(view);
    setState({ status: 'in', view, offline, onlineAt });
    setPropertyIdState((current) => {
      const stored = localStorage.getItem('gh:property');
      const ids = view.properties.map((p) => p.id);
      if (current && ids.includes(current)) return current;
      if (stored && ids.includes(stored)) return stored;
      return ids[0] ?? null;
    });
  }, []);

  const refreshOutbox = useCallback(async () => {
    try {
      setOutbox(await items());
    } catch {
      setOutbox([]);
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return;
    if (!hasAccessToken()) await refreshAccess();
    await flush((method, path, body, key) => replay(method, path, body, key));
    await refreshOutbox();
  }, [refreshOutbox]);

  useEffect(() => {
    onSessionEvents({
      refreshed: (view) => adopt(view as SessionView),
      loggedOut: () => setState({ status: 'out', reason: 'Your login has ended. Please log in again.' }),
    });
  }, [adopt]);

  // Start: try the server; with no connection, open the last session if it is recent enough.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const ok = await refreshAccess();
      if (ok) return;
      const saved = readSaved();
      if (!navigator.onLine && saved?.view.company) {
        const hours = (Date.now() - Date.parse(saved.onlineAt)) / 3_600_000;
        if (hours <= saved.view.company.settings.offlineMaxHours) {
          adopt({ ...saved.view, accessToken: '' }, true, saved.onlineAt);
          return;
        }
        setState({
          status: 'out',
          reason: 'This device has been offline too long. Connect to the internet and log in.',
        });
        return;
      }
      setState((s) => (s.status === 'starting' ? { status: 'out' } : s));
    })();
  }, [adopt]);

  useEffect(() => {
    const up = () => {
      setOnline(true);
      void (async () => {
        if (await refreshAccess()) await syncNow();
      })();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const unsub = subscribe(() => void refreshOutbox());
    void refreshOutbox();
    // Try the queue every half minute while anything waits.
    const timer = setInterval(() => {
      if (navigator.onLine) void syncNow();
    }, 30_000);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      unsub();
      clearInterval(timer);
    };
  }, [refreshOutbox, syncNow]);

  useEffect(() => {
    if (state.status === 'in' && !state.offline && online) void syncNow();
  }, [state.status, online, syncNow, state]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<SessionView>('/api/auth/login', { email, password });
      if (res.ok) {
        const previous = readSaved();
        if (previous && scopeOf(previous.view) !== scopeOf(res.data)) clearCache();
        adopt(res.data);
      }
      return res;
    },
    [adopt],
  );

  const pinLogin = useCallback(
    async (userId: string, pin: string) => {
      const res = await api.post<SessionView>('/api/auth/pin', { userId, pin });
      if (res.ok) {
        clearCache();
        adopt(res.data);
      }
      return res;
    },
    [adopt],
  );

  const register = useCallback(
    async (body: object) => {
      const res = await api.post<SessionView>('/api/auth/register', body);
      if (res.ok) {
        clearCache();
        adopt(res.data);
      }
      return res;
    },
    [adopt],
  );

  const logout = useCallback(async (force = false) => {
    const waiting = (await items()).length;
    if (waiting && !force) return { ok: false, waiting };
    await api.post('/api/auth/logout');
    setAccessToken(null);
    clearCache();
    localStorage.removeItem(SAVED);
    setState({ status: 'out' });
    return { ok: true, waiting };
  }, []);

  const reload = useCallback(async () => {
    const res = await api.get<SessionView>('/api/me/session');
    if (res.ok) adopt(res.data);
  }, [adopt]);

  const enterSupport = useCallback((view: SessionView) => adopt(view), [adopt]);
  const leaveSupport = useCallback(async () => {
    setAccessToken(null);
    clearCache();
    // The refresh cookie still belongs to the admin's own session.
    if (await refreshAccess()) await reload();
    else setState({ status: 'out' });
  }, [reload]);

  const setPropertyId = useCallback((id: string) => {
    localStorage.setItem('gh:property', id);
    setPropertyIdState(id);
  }, []);

  const value = useMemo<SessionApi>(
    () => ({
      state,
      login,
      pinLogin,
      register,
      logout,
      reload,
      online,
      outbox,
      syncNow,
      propertyId,
      setPropertyId,
      enterSupport,
      leaveSupport,
    }),
    [
      state,
      login,
      pinLogin,
      register,
      logout,
      reload,
      online,
      outbox,
      syncNow,
      propertyId,
      setPropertyId,
      enterSupport,
      leaveSupport,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}

/** The logged-in view; only for screens behind the login. */
export function useMe() {
  const s = useSession();
  if (s.state.status !== 'in') throw new Error('useMe needs a logged-in session');
  const view = s.state.view;
  const propertyId = s.propertyId ?? view.properties[0]?.id ?? null;
  return {
    ...s,
    view,
    offline: s.state.offline || !s.online,
    propertyId,
    property: view.properties.find((p) => p.id === propertyId) ?? null,
    currency: view.company?.currency ?? 'RWF',
    can: (p: Permission, propertyScoped = true) => can(view.access, p, propertyScoped ? propertyId : null),
    canSomewhere: (p: Permission) => canSomewhere(view.access, p),
  };
}
