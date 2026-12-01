import { afterEach, describe, expect, it, vi } from 'vitest';
import { request } from './api';

/** A fetch that never answers until it is aborted, like a server that is too slow. */
function hangingFetch() {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
}

describe('the API helper', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says the server is too slow, not that there is no connection, when a request runs out of time', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());
    const pending = request('GET', '/api/today');
    await vi.advanceTimersByTimeAsync(20_000);
    const res = await pending;
    expect(res).toMatchObject({ ok: false, code: 'timeout' });
    expect(res.ok ? '' : res.error).toContain('taking too long');
  });

  it('still says there is no connection when the network itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const res = await request('GET', '/api/today');
    expect(res).toMatchObject({ ok: false, code: 'offline' });
  });
});
