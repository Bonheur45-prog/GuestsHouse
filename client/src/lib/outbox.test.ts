import { beforeEach, describe, expect, it } from 'vitest';
import { enqueue, flush, items, remove, setOutboxOwner } from './outbox';

async function clear() {
  for (const i of await items()) await remove(i.key);
}

describe('the outbox', () => {
  beforeEach(async () => {
    setOutboxOwner('company-a:user-1');
    await clear();
  });

  it('sends waiting writes in the order they were made, each with its own key', async () => {
    await enqueue({ key: 'k1', action: 'stay.create', label: 'first', method: 'POST', path: '/a', body: { n: 1 } });
    await new Promise((r) => setTimeout(r, 5));
    await enqueue({ key: 'k2', action: 'payment.create', label: 'second', method: 'POST', path: '/b', body: { n: 2 } });
    const sent: string[] = [];
    const result = await flush(async (_m, path, _b, key) => {
      sent.push(`${path}:${key}`);
      return { ok: true };
    });
    expect(sent).toEqual(['/a:k1', '/b:k2']);
    expect(result.sent).toBe(2);
    expect(await items()).toHaveLength(0);
  });

  it('stops at the first write that still can not reach the server, keeping the order', async () => {
    await enqueue({ key: 'k1', action: 'stay.create', label: 'first', method: 'POST', path: '/a', body: {} });
    await new Promise((r) => setTimeout(r, 5));
    await enqueue({ key: 'k2', action: 'payment.create', label: 'second', method: 'POST', path: '/b', body: {} });
    const sent: string[] = [];
    await flush(async (_m, path) => {
      sent.push(path);
      return { ok: false, code: 'offline' };
    });
    expect(sent).toEqual(['/a']);
    expect((await items()).map((i) => i.status)).toEqual(['waiting', 'waiting']);
  });

  it('moves a refused write to "needs attention" with the reason, and never retries it', async () => {
    await enqueue({
      key: 'k1',
      action: 'stay.create',
      label: 'Check-in room 101',
      method: 'POST',
      path: '/a',
      body: {},
    });
    await flush(async () => ({ ok: false, code: 'room_taken', error: 'That room is already taken for those dates.' }));
    const [item] = await items();
    expect(item?.status).toBe('attention');
    expect(item?.error).toContain('already taken');
    let calls = 0;
    await flush(async () => {
      calls += 1;
      return { ok: true };
    });
    expect(calls).toBe(0);
  });

  it("never sends another person's queued work", async () => {
    await enqueue({ key: 'k1', action: 'stay.create', label: 'theirs', method: 'POST', path: '/a', body: {} });
    setOutboxOwner('company-a:user-2');
    expect(await items()).toHaveLength(0);
    setOutboxOwner('company-a:user-1');
    expect(await items()).toHaveLength(1);
  });
});
