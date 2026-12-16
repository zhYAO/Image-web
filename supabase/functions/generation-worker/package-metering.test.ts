import { expect, it } from 'vitest';
import { generateOpenAiImage } from '../_shared/image-providers';

const ref = { mimeType: 'image/png' as const, file: new Blob([atob('iVBORw0KGgo=')], { type: 'image/png' }) };
const input = {
  model: 'gpt-image-2.6-flare',
  aspectRatio: '16:9' as const,
  resolution: '1K' as const,
  prompt: 'test',
  references: [ref, ref],
};
const okResponse = (model?: string, requestId?: string) =>
  Response.json(
    {
      ...(model !== undefined ? { model } : {}),
      data: [{ b64_json: 'iVBORw0KGgo=' }],
      usage: { input_tokens: 100, output_tokens: 500, total_tokens: 600 },
    },
    requestId ? { headers: { 'x-request-id': requestId } } : undefined,
  );

it('preserves supplier image metering in the same durable result checkpoint', async () => {
  const result = await generateOpenAiImage(input, 'test-only', async () => okResponse(input.model, 'receipt-1'));
  expect(result.metering).toEqual({
    source: 'provider_response',
    model: input.model,
    resolvedModel: input.model,
    providerRequestId: 'receipt-1',
    generatedImages: 1,
    inputReferences: 2,
    outputWidth: 1536,
    outputHeight: 1024,
  });
});

it('keeps a delivered image while marking missing model or request id unverified', async () => {
  for (const [model, requestId] of [
    [undefined, 'receipt-1'],
    [input.model, undefined],
  ] as const) {
    const result = await generateOpenAiImage(input, 'test-only', async () => okResponse(model, requestId));
    expect(result.bytesBase64).toBe('iVBORw0KGgo=');
    expect(result.metering).toBeUndefined();
    expect(result.meteringIssue).toBe('provider_usage_unverified');
  }
});

it('retains the actual returned model for independent tariff validation', async () => {
  const result = await generateOpenAiImage(input, 'test-only', async () =>
    okResponse('unexpected-model', 'receipt-1'),
  );
  expect(result.metering?.resolvedModel).toBe('unexpected-model');
});
