import type { OfflineAction } from '../contracts';

/**
 * THE OUTBOX: writes made with no connection, kept on the device in IndexedDB and sent in
 * the order they were made when the connection returns. Each keeps its Idempotency-Key, so
 * a write that reached the server before the connection dropped is never done twice.
 *
 * A write the server refuses is not retried: it moves to "Needs attention" with the
 * server's reason, for a person to sort out.
 */

export interface OutboxItem {
  key: string;
  action: OfflineAction;
  label: string;
  method: 'POST' | 'PATCH';
  path: string;
  body: unknown;
  createdAt: string;
  owner: string;
  status: 'waiting' | 'attention';
  error?: string;
}

const DB = 'guestshouse';
const STORE = 'outbox';
let owner = 'anonymous';
const listeners = new Set<() => void>();

/** Whose queue this is (company and person); another person never sends someone else's work. */
export function setOutboxOwner(id: string): void {
  owner = id;
  notify();
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

function notify(): void {
  for (const l of listeners) l();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function enqueue(item: Omit<OutboxItem, 'createdAt' | 'owner' | 'status'>): Promise<void> {
  await run('readwrite', (s) => s.put({ ...item, createdAt: new Date().toISOString(), owner, status: 'waiting' }));
  notify();
}

export async function items(): Promise<OutboxItem[]> {
  const all = (await run('readonly', (s) => s.getAll())) as OutboxItem[];
  return all.filter((i) => i.owner === owner).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function remove(key: string): Promise<void> {
  await run('readwrite', (s) => s.delete(key));
  notify();
}

async function put(item: OutboxItem): Promise<void> {
  await run('readwrite', (s) => s.put(item));
  notify();
}

let flushing = false;

/**
 * Sends waiting writes in order. Stops at the first one that can not reach the server
 * (still no connection, or a server fault), so the order is kept.
 */
export async function flush(
  send: (
    method: string,
    path: string,
    body: unknown,
    key: string,
  ) => Promise<{ ok: boolean; code?: string; error?: string }>,
): Promise<{ sent: number; attention: number }> {
  if (flushing) return { sent: 0, attention: 0 };
  flushing = true;
  let sent = 0;
  let attention = 0;
  try {
    for (const item of await items()) {
      if (item.status !== 'waiting') continue;
      const result = await send(item.method, item.path, item.body, item.key);
      if (result.ok) {
        await remove(item.key);
        sent += 1;
        continue;
      }
      if (
        result.code === 'offline' ||
        result.code === 'timeout' ||
        result.code === 'server_error' ||
        result.code === 'in_progress' ||
        result.code === 'not_logged_in'
      )
        break;
      await put({ ...item, status: 'attention', error: result.error ?? 'The server refused this.' });
      attention += 1;
    }
  } finally {
    flushing = false;
  }
  return { sent, attention };
}
