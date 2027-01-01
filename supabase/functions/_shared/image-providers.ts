export type ImageAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
export type ImageResolution = '1K' | '2K';

export interface ProviderReference {
  file: Blob;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface ProviderImageInput {
  // Internal worker choice. Never read this from a prompt or client params.
  canvas?: '1056x1408';
  aspectRatio: ImageAspectRatio;
  model: string;
  prompt: string;
  references: ProviderReference[];
  resolution: ImageResolution;
  targetWidth?: number;
  targetHeight?: number;
}

export interface ProviderImageMetering {
  source:'provider_response';model:string;resolvedModel:string;providerRequestId:string;generatedImages:number;inputReferences:number;outputWidth:number;outputHeight:number;
}
/** Private checkpoint telemetry; directory-rate estimates require a separate reviewed tariff. */
export interface OpenAiImageUsageReceipt {
 provider:'openai';source:'provider_response';requestedModel:string;resolvedModel?:string;providerRequestId?:string;
 size:OpenAiImageSize;quality:'medium';serviceTier?:string;usage?:Record<string,unknown>;reviewReason?:'usage_unverified';
}
export interface ProviderImageResult {
  providerUsage?:OpenAiImageUsageReceipt;
  metering?:ProviderImageMetering;
  meteringIssue?:'provider_usage_unverified';
  bytesBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  providerRequestId?: string;
}

export class ImageProviderError extends Error {
  constructor(
    readonly code: 'moderation' | 'provider_error' | 'provider_unavailable',
    message: string,
    readonly retryable: boolean,
    readonly outcome: 'rejected' | 'unknown' = 'unknown',
  ) {
    super(message);
    this.name = 'ImageProviderError';
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function string(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function base64ImageMimeType(value: string): ProviderImageResult['mimeType'] {
  if (value.startsWith('/9j/')) return 'image/jpeg';
  if (value.startsWith('iVBORw0KGgo')) return 'image/png';
  if (value.startsWith('UklGR')) return 'image/webp';
  throw new ImageProviderError('provider_error', 'provider_response_unsupported_image', false);
}

function providerHttpError(status: number, body: unknown) {
  // Transport/server/decoding failures do not prove that generation was rejected.
  // Only explicit client-rejection HTTP statuses may enter ordinary failed retry.
  const outcome = [400, 401, 403, 404, 422, 429].includes(status) ? 'rejected' : 'unknown';
  const error = object(object(body)?.error);
  const reason = String(error?.code ?? error?.type ?? error?.status ?? '').toLowerCase();
  if (outcome === 'rejected' && /safety|moderation|sensitive/.test(reason)) {
    return new ImageProviderError('moderation', 'provider_content_blocked', false, outcome);
  }
  return new ImageProviderError(
    status === 429 || status >= 500 ? 'provider_unavailable' : 'provider_error',
    `provider_http_${status}`,
    status === 429 || status >= 500,
    outcome,
  );
}

export type OpenAiImageSize = '1024x1024' | '1024x1536' | '1536x1024' | '1056x1408';
export function resolveOpenAiImageSize(input: Pick<ProviderImageInput, 'aspectRatio' | 'targetWidth' | 'targetHeight' | 'canvas'>): {
  size: OpenAiImageSize;
  width: number;
  height: number;
} {
  if (input.targetWidth !== undefined || input.targetHeight !== undefined) {
    if (
      !Number.isInteger(input.targetWidth)
      || !Number.isInteger(input.targetHeight)
      || input.targetWidth! < 1
      || input.targetHeight! < 1
      || input.targetWidth! > 8192
      || input.targetHeight! > 8192
    ) {
      throw new ImageProviderError('provider_error', 'openai_configuration_or_geometry_invalid', false, 'rejected');
    }
    if (input.targetWidth! > input.targetHeight!) return { size: '1536x1024', width: 1536, height: 1024 };
    if (input.targetHeight! > input.targetWidth!) return { size: '1024x1536', width: 1024, height: 1536 };
    return { size: '1024x1024', width: 1024, height: 1024 };
  }
  if (input.canvas === '1056x1408' && input.aspectRatio === '3:4') {
    return { size: '1056x1408', width: 1056, height: 1408 };
  }
  switch (input.aspectRatio) {
    case '1:1':
      return { size: '1024x1024', width: 1024, height: 1024 };
    case '3:4':
    case '9:16':
      return { size: '1024x1536', width: 1024, height: 1536 };
    case '4:3':
    case '16:9':
      return { size: '1536x1024', width: 1536, height: 1024 };
    default:
      throw new ImageProviderError('provider_error', 'openai_configuration_or_geometry_invalid', false, 'rejected');
  }
}

function openAiUsageReceipt(
  root: Record<string, unknown> | undefined,
  model: string,
  size: OpenAiImageSize,
  requestId: string | undefined,
): OpenAiImageUsageReceipt {
  const receipt: OpenAiImageUsageReceipt = {
    provider: 'openai',
    source: 'provider_response',
    requestedModel: model,
    size,
    quality: 'medium',
  };
  if (requestId && requestId.length <= 200 && !/[\r\n]/.test(requestId)) receipt.providerRequestId = requestId;
  if (typeof root?.model === 'string' && root.model.length <= 100) receipt.resolvedModel = root.model;
  if (['default', 'flex', 'priority', 'scale'].includes(String(root?.service_tier))) {
    receipt.serviceTier = String(root?.service_tier);
  }
  const raw = object(root?.usage);
  let invalid = false;
  const counters = (value: unknown, keys: string[]) => {
    const input = object(value);
    const out: Record<string, number> = {};
    if (!input) return out;
    for (const key of keys) {
      if (input[key] === undefined) continue;
      const n = input[key];
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 1000000000) {
        invalid = true;
        continue;
      }
      out[key] = n;
    }
    return out;
  };
  const totals = counters(raw, ['input_tokens', 'output_tokens', 'total_tokens']);
  const detail = object(raw?.input_tokens_details);
  const input = counters(detail, ['text_tokens', 'image_tokens', 'cached_tokens']);
  const cached = counters(detail?.cached_tokens_details, ['text_tokens', 'image_tokens']);
  const output = counters(raw?.output_tokens_details, ['text_tokens', 'image_tokens']);
  const knownSum = (values: Record<string, number>, a: string, b: string, n: number | undefined) => {
    if (n !== undefined && values[a] !== undefined && values[b] !== undefined && values[a] + values[b] !== n) {
      invalid = true;
    }
  };
  knownSum(totals, 'input_tokens', 'output_tokens', totals.total_tokens);
  knownSum(input, 'text_tokens', 'image_tokens', totals.input_tokens);
  knownSum(cached, 'text_tokens', 'image_tokens', input.cached_tokens);
  knownSum(output, 'text_tokens', 'image_tokens', totals.output_tokens);
  if (input.cached_tokens !== undefined && totals.input_tokens !== undefined && input.cached_tokens > totals.input_tokens) {
    invalid = true;
  }
  if (!invalid && totals.input_tokens !== undefined && totals.output_tokens !== undefined && totals.total_tokens !== undefined) {
    receipt.usage = {
      ...totals,
      ...(Object.keys(input).length
        ? { input_tokens_details: { ...input, ...(Object.keys(cached).length ? { cached_tokens_details: cached } : {}) } }
        : {}),
      ...(Object.keys(output).length ? { output_tokens_details: output } : {}),
    };
  }
  // Missing fields remain unknown, including zero-cache and output modality; never assume them.
  if (
    !receipt.usage
    || !receipt.providerRequestId
    || !receipt.resolvedModel
    || !receipt.serviceTier
    || input.cached_tokens === undefined
    || input.text_tokens === undefined
    || input.image_tokens === undefined
    || output.text_tokens === undefined
    || output.image_tokens === undefined
    || (input.cached_tokens > 0 && (cached.text_tokens === undefined || cached.image_tokens === undefined))
  ) {
    receipt.reviewReason = 'usage_unverified';
  }
  return receipt;
}

/** Official Images API; one upstream attempt. Private references stay binary. */
export function isImageModel(model: unknown): model is 'gpt-image-2.6-sunburst' | 'gpt-image-2.6-flare' {
  return model === 'gpt-image-2.6-sunburst' || model === 'gpt-image-2.6-flare';
}

// Only short, single-reference product photos have a predictable layout.
// Keep the default planning budget for typography, A+, multiple references
// and freeform edits. Complexity is independent of output resolution/quality.
function photoComplexity(input: ProviderImageInput) {
  if (input.model !== 'gpt-image-2.6-flare' || input.references.length !== 1 ||
      input.targetWidth || input.targetHeight || input.prompt.length > 700) return;
  const role = /^制作一张独立电商摄影成片，(?:1:1|3:4|4:3|9:16|16:9)，1K，([^。\n]+)。/.exec(input.prompt)?.[1];
  if (role === '白底主图' || role === '配色与外观' || role === '材质特写') return 'low';
  if (role === '使用场景图' || role === '使用效果图') return 'medium';
}

// A provider may return a different raster for a custom request. Read only
// the PNG signature and the IHDR prefix. A bad header must not cause a retry.
function pngDimensions(image: string) {
  try {
    const header = atob(image.slice(0, 32));
    if (header.length !== 24 || header.slice(0, 16) !== '\x89PNG\r\n\x1a\n\0\0\0\rIHDR') return;
    const view = new DataView(Uint8Array.from(header, c => c.charCodeAt(0)).buffer);
    const width = view.getUint32(16), height = view.getUint32(20);
    if (width && height && width <= 8192 && height <= 8192) return { width, height };
  } catch {
    return;
  }
}

export async function generateOpenAiImage(
  input: ProviderImageInput,
  apiKey: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ProviderImageResult> {
  if (
    !apiKey.trim()
    || /^replace_/i.test(apiKey)
    || !isImageModel(input.model)
    || input.resolution !== '1K'
    || input.references.length > 10
  ) {
    throw new ImageProviderError('provider_error', 'openai_configuration_or_geometry_invalid', false, 'rejected');
  }
  const geometry = resolveOpenAiImageSize(input);
  const complexity = photoComplexity(input);
  const fields = {
    model: input.model,
    prompt: input.prompt,
    n: 1,
    size: geometry.size,
    quality: 'medium',
    output_format: 'png',
    ...(complexity ? { complexity } : {}),
  };
  let body: BodyInit;
  const headers: Record<string, string> = { authorization: `Bearer ${apiKey}` };
  if (input.references.length) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
    for (const [r, reference] of input.references.entries()) {
      const { file, mimeType } = reference;
      if (!(file instanceof Blob) || !file.size || file.size > 10 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
        throw new ImageProviderError('provider_error', 'invalid_private_reference', false, 'rejected');
      }
      form.append(
        'image[]',
        file.type === mimeType ? file : file.slice(0, file.size, mimeType),
        `reference-${r}.${reference.mimeType === 'image/jpeg' ? 'jpg' : reference.mimeType.split('/')[1]}`,
      );
    }
    body = form;
  } else {
    body = JSON.stringify(fields);
    headers['content-type'] = 'application/json';
  }
  const response = await fetcher(`https://api.openai.com/v1/images/${input.references.length ? 'edits' : 'generations'}`, {
    method: 'POST',
    headers,
    body,
    signal,
  });
  // Bound JSON before decoding; no supplier URL is fetched or exposed to clients.
  if (!response.body) throw new ImageProviderError('provider_error', 'provider_response_missing_body', false);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      bytes += r.value.byteLength;
      if (bytes > 42 * 1024 * 1024) throw new ImageProviderError('provider_error', 'provider_response_too_large', false);
      text += decoder.decode(r.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ImageProviderError('provider_error', 'provider_response_invalid_json', false);
  }
  if (!response.ok) throw providerHttpError(response.status, value);
  const root = object(value);
  const data = Array.isArray(root?.data) ? root.data : [];
  const first = object(data[0]);
  const image = string(first?.b64_json);
  if (data.length !== 1 || !image || image.length > 42 * 1024 * 1024 || base64ImageMimeType(image) !== 'image/png') {
    throw new ImageProviderError('provider_error', 'provider_response_invalid_image', false);
  }
  const requestId = response.headers.get('x-request-id') ?? undefined;
  const providerUsage = openAiUsageReceipt(root, input.model, geometry.size, requestId);
  const result: ProviderImageResult = {
    bytesBase64: image,
    mimeType: 'image/png',
    providerRequestId: requestId,
    providerUsage,
  };
  const measured = geometry.size === '1056x1408' ? pngDimensions(image) : geometry;
  if (measured && providerUsage.resolvedModel && providerUsage.providerRequestId) {
    result.metering = {
      source: 'provider_response',
      model: input.model,
      resolvedModel: providerUsage.resolvedModel,
      providerRequestId: providerUsage.providerRequestId,
      generatedImages: 1,
      inputReferences: input.references.length,
      outputWidth: measured.width,
      outputHeight: measured.height,
    };
  } else {
    result.meteringIssue = 'provider_usage_unverified';
  }
  return result;
}
