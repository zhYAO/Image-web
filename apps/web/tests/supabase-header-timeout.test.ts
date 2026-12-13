import { afterEach, expect, it, vi } from 'vitest';
import { fetchWithHeaderTimeout } from '@/lib/supabase/header-timeout';

const upload = 'https://example.invalid/storage/v1/object/uploads/abc/ref.png';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('only allows a longer send for private reference writes and retains a hard timeout', async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  vi.stubGlobal('fetch', (_input: unknown, init: RequestInit) => {
    signals.push(init.signal!);
    return new Promise<Response>(resolve => init.signal!.addEventListener('abort', () => resolve(new Response())));
  });
  const controller = new AbortController();
  const calls = [
    fetchWithHeaderTimeout(upload, { method: 'POST' }),
    fetchWithHeaderTimeout(new Request(upload, { method: 'PUT' })),
    fetchWithHeaderTimeout('https://example.invalid/rest/v1/rpc/reserve_preview_usage', { method: 'POST' }),
    fetchWithHeaderTimeout(upload),
    fetchWithHeaderTimeout(upload, { method: 'DELETE' }),
    fetchWithHeaderTimeout(upload, { method: 'POST', signal: controller.signal }),
  ];
  controller.abort();
  expect(signals[5]?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(signals.map(signal => signal.aborted)).toEqual([false, false, true, true, true, true]);
  await vi.advanceTimersByTimeAsync(105_000);
  expect(signals.every(signal => signal.aborted)).toBe(true);
  await Promise.all(calls);
});

it('clears the deadline after headers arrive', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response()));
  await fetchWithHeaderTimeout(upload, { method: 'POST' });
  expect(vi.getTimerCount()).toBe(0);
});
