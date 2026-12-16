import { describe, expect, it, vi } from 'vitest';
import { activeChatModel, readiness, relayEnvironment } from '../_shared/openai-runtime.ts';

describe('OpenAI runtime', () => {
  it('uses database activation for absent flags and keeps explicit pauses', async () => {
    const flag = 'ZIMAGE_OPENAI_ENABLED';
    for (const active of [false, true]) {
      const env = await relayEnvironment(() => undefined, async () => active);
      expect(env(flag)).toBe(String(active));
      expect(env('ZIMAGE_OPENAI_VISION_MODEL')).toBe(activeChatModel);
      expect(env('OPENAI_API_KEY')).toBeUndefined();
    }
    expect((await relayEnvironment(() => 'false', async () => true))(flag)).toBe('false');
    expect((await relayEnvironment(() => undefined, async () => { throw Error(); }))(flag)).toBe('false');
  });

  it('reads only the model catalog and returns no credentials or unrelated IDs', async () => {
    const env = await relayEnvironment(n => n === 'OPENAI_API_KEY' ? 'private-value' : undefined, async () => true);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [{ id: activeChatModel }, { id: 'unrelated' }] }));
    const result = await readiness(env, fetcher);
    expect(await result.json()).toEqual({ catalogStatus: 200, models: [activeChatModel], enabled: true, keyConfigured: true, textModelsConfigured: true });
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/models');
    expect(fetcher.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET');
  });
});
