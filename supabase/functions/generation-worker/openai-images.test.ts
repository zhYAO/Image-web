import { expect, it, vi } from 'vitest';
import { generateOpenAiImage, type ProviderImageInput } from '../_shared/image-providers';

const input: ProviderImageInput = {
  model: 'gpt-image-2.6-flare',
  prompt: 'Test',
  aspectRatio: '1:1',
  resolution: '1K',
  references: [],
};
const pngBase64 = 'iVBORw0KGgoAAA==';
const response = (model = input.model) =>
  Response.json(
    { data: [{ b64_json: pngBase64 }], model, usage: { total_tokens: 100 } },
    { headers: { 'x-request-id': 'openai-test' } },
  );

it('uses the Images API with the explicit model and bounded PNG output', async () => {
  const fetcher = vi.fn(async () => response());
  const r = await generateOpenAiImage(input, 'test-only', fetcher);
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations');
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({
    model: input.model,
    n: 1,
    size: '1024x1024',
    quality: 'medium',
    output_format: 'png',
  });
  expect(r.providerRequestId).toBe('openai-test');
  expect(r.metering).toEqual({
    source: 'provider_response',
    model: 'gpt-image-2.6-flare',
    resolvedModel: 'gpt-image-2.6-flare',
    providerRequestId: 'openai-test',
    generatedImages: 1,
    inputReferences: 0,
    outputWidth: 1024,
    outputHeight: 1024,
  });
});

it.each([
  [{ aspectRatio: '3:4' as const }, '1024x1536', 1024, 1536],
  [{ aspectRatio: '9:16' as const }, '1024x1536', 1024, 1536],
  [{ aspectRatio: '4:3' as const }, '1536x1024', 1536, 1024],
  [{ aspectRatio: '16:9' as const }, '1536x1024', 1536, 1024],
  [{ aspectRatio: '1:1' as const, targetWidth: 1464, targetHeight: 600 }, '1536x1024', 1536, 1024],
])('maps requested geometry %j to OpenAI size %s', async (patch, size, width, height) => {
  const fetcher = vi.fn(async () => response('gpt-image-2.6-sunburst'));
  const r = await generateOpenAiImage({ ...input, model: 'gpt-image-2.6-sunburst', ...patch }, 'test-only', fetcher);
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({
    model: 'gpt-image-2.6-sunburst',
    size,
  });
  expect(r.providerUsage?.size).toBe(size);
  expect(r.metering).toMatchObject({ outputWidth: width, outputHeight: height });
});

it('sends up to 10 private reference bytes as multipart edits without a public image URL', async () => {
  const refs = Array.from({ length: 10 }, () => ({ file: new Blob([atob(pngBase64)], { type: 'image/png' }), mimeType: 'image/png' as const }));
  const fetcher = vi.fn(async () => response());
  const r = await generateOpenAiImage({ ...input, references: refs }, 'test-only', fetcher);
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/edits');
  const form = fetcher.mock.calls[0]![1]!.body as FormData;
  expect(form.getAll('image[]')).toHaveLength(10);
  expect(form.get('image[]')).toBeInstanceOf(Blob);
  expect(form.get('model')).toBe(input.model);
  expect(form.get('image_url')).toBeNull();
  expect(r.metering?.inputReferences).toBe(10);
});

it('does not retry an ambiguous response or follow a returned image URL', async () => {
  const fetcher = vi.fn(async () => Response.json({ data: [{ url: 'https://untrusted.invalid/image' }] }));
  await expect(generateOpenAiImage(input, 'test-only', fetcher)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('rejects unconfigured keys, models, >10 references, and unsupported geometry before transport', async () => {
  const fetcher = vi.fn();
  const elevenRefs = Array.from({ length: 11 }, () => ({ file: new Blob([atob(pngBase64)], { type: 'image/png' }), mimeType: 'image/png' as const }));
  for (const [change, key] of [
    [{}, ''],
    [{ model: 'gpt-image-unknown' }, 'test'],
    [{ resolution: '2K' as const }, 'test'],
    [{ references: elevenRefs }, 'test'],
  ] as const) {
    await expect(generateOpenAiImage({ ...input, ...change }, key, fetcher)).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it('retains server failures as unknown and marks explicit moderation as rejected', async () => {
  await expect(
    generateOpenAiImage(input, 'test', async () => Response.json({ error: { code: 'moderation_blocked' } }, { status: 400 })),
  ).rejects.toMatchObject({ code: 'moderation', outcome: 'rejected' });
  await expect(
    generateOpenAiImage(input, 'test', async () => Response.json({ error: {} }, { status: 500 })),
  ).rejects.toMatchObject({ outcome: 'unknown' });
});

it('retains only bounded numeric usage dimensions for private cost auditing', async () => {
  const usage = {
    input_tokens: 100,
    output_tokens: 1449,
    total_tokens: 1549,
    input_tokens_details: {
      text_tokens: 60,
      image_tokens: 40,
      cached_tokens: 20,
      cached_tokens_details: { text_tokens: 10, image_tokens: 10 },
    },
    output_tokens_details: { image_tokens: 1449, text_tokens: 0 },
    untrusted: 'private prompt',
  };
  const r = await generateOpenAiImage(
    input,
    'test',
    async () =>
      Response.json(
        { data: [{ b64_json: pngBase64 }], usage, model: input.model, service_tier: 'default' },
        { headers: { 'x-request-id': 'usage-test' } },
      ),
  );
  expect(r.providerUsage).toMatchObject({
    provider: 'openai',
    source: 'provider_response',
    requestedModel: input.model,
    resolvedModel: input.model,
    providerRequestId: 'usage-test',
    size: '1024x1024',
    quality: 'medium',
    serviceTier: 'default',
    usage: { input_tokens: 100, output_tokens: 1449, input_tokens_details: { cached_tokens: 20 } },
  });
  expect(JSON.stringify(r.providerUsage)).not.toContain('private prompt');
});

it.each([
  undefined,
  { input_tokens: -1 },
  { input_tokens: 1.5 },
  { input_tokens: 1000000001 },
  { input_tokens: 5, output_tokens: 10, total_tokens: 12 },
])('keeps delivered images without inventing cost when usage is absent or invalid (%s)', async (usage) => {
  const r = await generateOpenAiImage(input, 'test', async () =>
    Response.json({ data: [{ b64_json: pngBase64 }], usage }),
  );
  expect(r.bytesBase64).toBeTruthy();
  expect(r.providerUsage?.usage).toBeUndefined();
  expect(r.providerUsage?.reviewReason).toBe('usage_unverified');
});
