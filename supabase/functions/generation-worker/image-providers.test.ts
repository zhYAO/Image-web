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
