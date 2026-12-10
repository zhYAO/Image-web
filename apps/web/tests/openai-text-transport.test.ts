import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatProviderFailure } from '@/server/chat/chat-providers';
import { openaiEdgeConfiguration, requestOpenAiStage } from '@/server/commerce-package/package-providers';
import { packageRuntimeReady } from '@/server/commerce-package/package-runtime';

afterEach(() => vi.unstubAllEnvs());

function stubOpenAiEdge(enabled = 'true') {
  vi.stubEnv('ZIMAGE_OPENAI_ENABLED', enabled);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test_only');
  vi.stubEnv('OPENAI_API_KEY', '');
}

const validPackageConfig = {
  costVersion: '2026-12-10.1',
  saleVersion: '2026-12-10.1',
  costs: {
    imageModel: 'gpt-image-2.6-flare',
    imageResolution: '1K' as const,
    imageOutputNano: '700000000',
    extraReferenceNano: '0',
    imageOutputLowNano: '500000000',
    visionModel: 'gpt-6.1-sol',
    visionInputPerMillionNano: '1000000',
    visionOutputPerMillionNano: '2000000',
    plannerModel: 'gpt-6.1-sol',
    plannerInputPerMillionNano: '1000000',
    plannerOutputPerMillionNano: '2000000',
    visionMaxInputTokens: 32000,
    visionMaxOutputTokens: 4000,
    plannerMaxInputTokens: 32000,
    plannerMaxOutputTokens: 4000,
    evidence: 'synthetic-openai-only-cost-evidence',
  },
  sale: {
    markupBps: 1500,
    minimumMinor: 70,
    quoteSeconds: 600,
    settlement: 'fixed_images' as const,
    priceEvidence: 'synthetic-openai-only-price-evidence',
    imagePrices: [
      { model: 'gpt-image-2.6-flare', resolution: '1K' as const, spec: 'standard' as const, estimatedUnitCostNano: '700000000' },
      { model: 'gpt-image-2.6-sunburst', resolution: '1K' as const, spec: 'standard' as const, estimatedUnitCostNano: '700000000' },
    ],
    sharedCostPolicy: 'include_once_if_any_success' as const,
    minimumPolicy: 'whole_order' as const,
    refund: 'successful_images' as const,
  },
};

describe('OpenAI text Edge relay transport', () => {
  it('resolves only Supabase credentials to /functions/v1/openai-text without a Web OpenAI key', () => {
    stubOpenAiEdge('true');
    expect(openaiEdgeConfiguration()).toEqual({
      endpoint: 'https://project.supabase.co/functions/v1/openai-text',
      key: 'sb_secret_test_only',
    });
  });

  it('rejects new stage requests when ZIMAGE_OPENAI_ENABLED is false, while allowing recoverOnly', async () => {
    stubOpenAiEdge('false');
    expect(() => openaiEdgeConfiguration(true)).toThrow('package_provider_configuration_missing');
    expect(openaiEdgeConfiguration(false)).toEqual({
      endpoint: 'https://project.supabase.co/functions/v1/openai-text',
      key: 'sb_secret_test_only',
    });

    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      text: '{"text":"已恢复文案"}',
      model: 'gpt-6.1-sol',
      usage: { cachedInputTokens: 0, cacheWriteTokens: 0, inputTokens: 120, outputTokens: 40, totalTokens: 160 },
    })));
    const recovered = await requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'optimize',
      recoverOnly: true,
    }, fetcher);
    expect(recovered.text).toBe('{"text":"已恢复文案"}');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://project.supabase.co/functions/v1/openai-text');
    expect(new Headers(init?.headers).get('apikey')).toBe('sb_secret_test_only');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  });

  it('maps optimize relay_not_started to a definite rejected ChatProviderFailure', async () => {
    stubOpenAiEdge('true');
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'relay_not_started' }), { status: 503 }));
    await expect(requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'optimize',
      prompt: '优化标题',
    }, fetcher)).rejects.toMatchObject({
      code: 'provider_unavailable',
      retryable: false,
      outcome: 'rejected',
    });
    await expect(requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'optimize',
      prompt: '优化标题',
    }, fetcher)).rejects.toBeInstanceOf(ChatProviderFailure);
  });

  it('treats ambiguous HTTP or transport failures as package_provider_outcome_unknown', async () => {
    stubOpenAiEdge('true');
    await expect(requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'planning',
      prompt: '规划文案',
    }, async () => new Response('{}', { status: 502 }))).rejects.toThrow('package_provider_outcome_unknown');

    await expect(requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'analysis',
      prompt: '分析商品图',
    }, async () => { throw new TypeError('network down'); })).rejects.toThrow('package_provider_outcome_unknown');
  });

  it('parses valid receipts including optional cacheWriteTokens and totalTokens', async () => {
    stubOpenAiEdge('true');
    const receipt = await requestOpenAiStage({
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      operation: 'analysis',
      prompt: '分析商品图',
    }, async () => new Response(JSON.stringify({
      text: '{"facts":"陶瓷杯"}',
      model: 'gpt-6.1-sol',
      resolvedModel: 'gpt-6.1-sol',
      providerRequestId: 'req_123',
      usage: { cachedInputTokens: 32, cacheWriteTokens: 16, inputTokens: 200, outputTokens: 80, totalTokens: 280 },
    })));
    expect(receipt).toMatchObject({
      text: '{"facts":"陶瓷杯"}',
      model: 'gpt-6.1-sol',
      usage: { cachedInputTokens: 32, cacheWriteTokens: 16, inputTokens: 200, outputTokens: 80, totalTokens: 280 },
    });
  });

  it('validates packageRuntimeReady only for OpenAI 1K image models when OpenAI Edge is enabled', () => {
    stubOpenAiEdge('true');
    expect(packageRuntimeReady(validPackageConfig)).toBe(true);
    expect(packageRuntimeReady({
      ...validPackageConfig,
      costs: { ...validPackageConfig.costs, imageModel: 'gpt-image-2.6-sunburst' },
    })).toBe(true);
    expect(packageRuntimeReady({
      ...validPackageConfig,
      costs: { ...validPackageConfig.costs, imageResolution: '2K' },
    })).toBe(false);
    expect(packageRuntimeReady({
      ...validPackageConfig,
      costs: { ...validPackageConfig.costs, imageModel: 'legacy-image-model' },
    })).toBe(false);

    stubOpenAiEdge('false');
    expect(packageRuntimeReady(validPackageConfig)).toBe(false);
  });
});
