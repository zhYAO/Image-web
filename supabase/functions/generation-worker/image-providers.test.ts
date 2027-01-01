import { describe, expect, it } from 'vitest';

import {
  generateOpenAiImage,
  ImageProviderError,
  resolveOpenAiImageSize,
  type ProviderImageInput,
} from '../_shared/image-providers';

const input: ProviderImageInput = {
  aspectRatio: '3:4',
  model: 'gpt-image-2.6-flare',
  prompt: 'A clean product photograph',
  references: [{ file: new Blob([atob('iVBORw0KGgoAAA==')], { type: 'image/png' }), mimeType: 'image/png' }],
  resolution: '1K',
};

describe('OpenAI image provider adapter', () => {
  it.each([
    ['1:1', '1024x1024', 1024, 1024],
    ['3:4', '1024x1536', 1024, 1536],
    ['9:16', '1024x1536', 1024, 1536],
    ['4:3', '1536x1024', 1536, 1024],
    ['16:9', '1536x1024', 1536, 1024],
  ] as const)('maps aspect ratio %s to %s', (aspectRatio, size, width, height) => {
    expect(resolveOpenAiImageSize({ aspectRatio })).toEqual({ size, width, height });
  });

  it('maps A+ targetWidth and targetHeight by orientation', () => {
    expect(resolveOpenAiImageSize({ aspectRatio: '1:1', targetWidth: 1464, targetHeight: 600 })).toEqual({
      size: '1536x1024',
      width: 1536,
      height: 1024,
    });
    expect(resolveOpenAiImageSize({ aspectRatio: '1:1', targetWidth: 800, targetHeight: 1200 })).toEqual({
      size: '1024x1536',
      width: 1024,
      height: 1536,
    });
    expect(resolveOpenAiImageSize({ aspectRatio: '16:9', targetWidth: 970, targetHeight: 970 })).toEqual({
      size: '1024x1024',
      width: 1024,
      height: 1024,
    });
  });

  it('rejects partial or out-of-range A+ target dimensions before transport', () => {
    expect(() => resolveOpenAiImageSize({ aspectRatio: '1:1', targetWidth: 1464 })).toThrow(
      'openai_configuration_or_geometry_invalid',
    );
    expect(() => resolveOpenAiImageSize({ aspectRatio: '1:1', targetWidth: 0, targetHeight: 600 })).toThrow(
      'openai_configuration_or_geometry_invalid',
    );
  });

  it('normalizes a provider safety response without retaining its prompt, URL or token', async () => {
    const rawProviderBody = {
      error: {
        message: 'sensitive prompt=https://private.example/image.png token=provider-secret',
        type: 'moderation_blocked',
      },
    };
    const fetcher = async () => new Response(JSON.stringify(rawProviderBody), {
      headers: { 'content-type': 'application/json' },
      status: 400,
    });

    let failure: unknown;
    try {
      await generateOpenAiImage(input, 'provider-secret', fetcher as typeof fetch);
    } catch (error: unknown) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ImageProviderError);
    expect(failure).toMatchObject({
      code: 'moderation',
      message: 'provider_content_blocked',
      retryable: false,
      outcome: 'rejected',
    });
    expect(JSON.stringify(failure)).not.toContain('sensitive prompt');
    expect(JSON.stringify(failure)).not.toContain('private.example');
    expect(JSON.stringify(failure)).not.toContain('provider-secret');
  });

  it.each([
    [200, '{}', 'unknown'],
    [200, 'not-json', 'unknown'],
    [503, '{"error":{"type":"moderation_blocked"}}', 'unknown'],
    [400, '{"error":{"type":"invalid_request"}}', 'rejected'],
    [429, '{"error":{"type":"rate_limit"}}', 'rejected'],
  ] as const)('classifies HTTP %s with body %s as %s', async (status, body, outcome) => {
    const fetcher = async () => new Response(body, { status });
    await expect(generateOpenAiImage(input, 'test-key', fetcher as typeof fetch))
      .rejects.toMatchObject({ outcome });
  });
});

describe('server-selected garment canvas', () => {
  it.each([[1056, 1408], [1024, 1536]])('keeps the request receipt separate from a %i × %i PNG', async (width, height) => {
    // Only the PNG signature, IHDR length, tag and dimensions are needed for metering.
    const png = new Uint8Array(32);
    png.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
    const view = new DataView(png.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    const result = await generateOpenAiImage({ ...input, canvas: '1056x1408' }, 'test', async (_url, init) => {
      expect((init?.body as FormData).get('size')).toBe('1056x1408');
      return Response.json({ model: input.model, data: [{ b64_json: btoa(String.fromCharCode(...png)) }] },
        { headers: { 'x-request-id': 'req_345' } });
    });
    expect(result.providerUsage?.size).toBe('1056x1408');
    expect(result.metering).toMatchObject({ outputWidth: width, outputHeight: height });
  });
  it('does not invent metering from an incomplete header or lose an already received result', async () => {
    const result = await generateOpenAiImage({ ...input, canvas: '1056x1408' }, 'test', async () =>
      Response.json({ model: input.model, data: [{ b64_json: 'iVBORw0KGgoAAA==' }] },
        { headers: { 'x-request-id': 'req_345' } }));
    expect(result.metering).toBeUndefined();
    expect(result.meteringIssue).toBe('provider_usage_unverified');
    expect(result.bytesBase64).toBe('iVBORw0KGgoAAA==');
  });
  it('cannot stretch other ratios or override fixed output targets', () => {
    const chosen = { ...input, canvas: '1056x1408' as const };
    expect(resolveOpenAiImageSize({ ...chosen, targetWidth: 780, targetHeight: 1040 }).size).toBe('1024x1536');
    expect(resolveOpenAiImageSize({ ...chosen, aspectRatio: '9:16' }).size).toBe('1024x1536');
    expect(resolveOpenAiImageSize({ ...chosen, aspectRatio: '4:3' }).size).toBe('1536x1024');
  });
});
