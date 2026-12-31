import { afterEach, expect, it, vi } from 'vitest';
import { TemporaryImageCache } from '@/gateways/temporary-image-cache';

afterEach(() => vi.useRealTimers());
it('limits both total bytes and entry count, drops oversized replacements and clears all timers', () => {
  vi.useFakeTimers();
  const cache = new TemporaryImageCache(2, 5, 4_000);
  const until = Date.now() + 6_000;
  const a = new Blob(['x']);
  const b = new Blob(['xy']);
  cache.put('a', a, until);
  cache.put('b', b, until);
  cache.put('c', a, until);
  expect(cache.get('a')).toBeUndefined();
  cache.put('d', new Blob(['abcd']), until);
  expect(cache.get('b')).toBeUndefined();
  expect(cache.get('c')).toBe(a);
  cache.put('d', new Blob(['abcdef']), until);
  cache.put('e', b, NaN);
  cache.put('f', new Blob(), until);
  expect(vi.getTimerCount()).toBe(1);
  cache.clear();
  expect(vi.getTimerCount()).toBe(0);
  expect(cache.get('c')).toBeUndefined();
});

it('uses absolute deadlines, even when timers are suspended or a read happens right before expiry', () => {
  vi.useFakeTimers();
  const cache = new TemporaryImageCache(3, 5, 4_000);
  const a = new Blob(['x']);
  cache.put('a', a, Date.now() + 100);
  cache.put('b', a, Date.now() + 9_000);
  vi.setSystemTime(Date.now() + 100);
  expect(cache.get('a')).toBeUndefined();
  expect(cache.get('b')).toBe(a);
  vi.advanceTimersByTime(4_000);
  expect(cache.get('b')).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});
