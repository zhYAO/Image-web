import { afterEach, expect, it, vi } from 'vitest';
import createNextConfig from '../next.config';

afterEach(() => { vi.unstubAllEnvs(); });

it('keeps next dev from rewriting repository instructions', async () => {
  vi.stubEnv('ZIMAGE_PUBLIC_IMAGE_BASE_URL', undefined);
  vi.stubEnv('NEXT_PUBLIC_STATIC_ASSET_BASE_URL', undefined);
  const config = await createNextConfig();
  expect(config.agentRules).toBe(false);
  expect(config.experimental?.agentFeedback).not.toBe(true);
});
