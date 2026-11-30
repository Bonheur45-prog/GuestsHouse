/**
 * A small copy of what the screens last showed (the room board, the menu, properties),
 * so the app still opens and shows something useful with no connection. It is only a
 * picture of the last answer: it is never used to decide anything, and screens say how
 * old it is. Kept per company and person, and wiped at logout.
 */

const PREFIX = 'gh:cache:';
let scope = 'none';

export function setCacheScope(id: string): void {
  scope = id;
}

export interface Cached<T> {
  data: T;
  savedAt: string;
}

export function saveCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(`${PREFIX}${scope}:${key}`, JSON.stringify({ data, savedAt: new Date().toISOString() }));
  } catch {
    // Storage full or blocked: the app still works online.
  }
}

export function readCache<T>(key: string): Cached<T> | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${scope}:${key}`);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  } catch {
    return null;
  }
}

export function clearCache(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch {
    // Nothing to clear.
  }
}
