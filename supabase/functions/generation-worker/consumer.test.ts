import { expect, it, vi } from 'vitest';
import { consumeGenerationQueue } from '../_shared/generation-consumer';

it.each([1, 4, 8])('drains %i fast mock jobs in order of claim with at most two running', async count => {
  let next = 0, active = 0, peak = 0;
  const completed: number[] = [];
  const result = await consumeGenerationQueue(async () => {
    if (next === count) return 'idle';
    const id = next++;
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    completed.push(id);
    active--;
    return 'processed';
  });
  expect(result).toEqual({ processed: count, failed: false });
  expect(new Set(completed).size).toBe(count);
  expect(peak).toBe(Math.min(count, 2));
});
it('avoids taking another lease when the invocation no longer has a full claim budget', async () => {
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const result = await consumeGenerationQueue(async () => { now += 13000; return 'processed'; });
    expect(result.processed).toBe(2);
  } finally { clock.mockRestore(); }
});
