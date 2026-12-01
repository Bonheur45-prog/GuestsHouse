import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { readCache, saveCache } from './cache';

/**
 * Loads one thing from the API for a screen. With `cacheKey`, the last answer is kept on
 * the device and shown (marked stale) when there is no connection.
 */
export function useResource<T>(path: string | null, options: { cacheKey?: string } = {}) {
  const [data, setData] = useState<T | null>(() =>
    options.cacheKey ? (readCache<T>(options.cacheKey)?.data ?? null) : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [staleSince, setStaleSince] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const mine = (seq.current += 1);
    setLoading(true);
    const res = await api.get<T>(path);
    if (mine !== seq.current) return;
    setLoading(false);
    if (res.ok) {
      setData(res.data);
      setError(null);
      setStaleSince(null);
      if (options.cacheKey) saveCache(options.cacheKey, res.data);
      return;
    }
    if ((res.code === 'offline' || res.code === 'timeout') && options.cacheKey) {
      const cached = readCache<T>(options.cacheKey);
      if (cached) {
        setData(cached.data);
        setStaleSince(cached.savedAt);
        setError(null);
        return;
      }
    }
    setError(res.error);
  }, [path, options.cacheKey]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, setData, error, loading, reload: load, staleSince };
}

/** What useResource gives back, for passing to a child. */
export type Resource<T> = ReturnType<typeof useResource<T>>;
