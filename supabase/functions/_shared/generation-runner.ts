import {
  isImageModel,
  generateOpenAiImage,
  ImageProviderError,
  type ImageAspectRatio,
  type ImageResolution,
  type ProviderImageResult,
  type ProviderImageInput,
  type ProviderReference,
} from './image-providers.ts';

export type AdminClient = {
  rpc(name: string, input?: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from(bucket: string): {
      download(path: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
      upload(path: string, body: Uint8Array, options: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    };
  };
};

interface QueueReference {
  bucket: string;
  id: string;
  mimeType: ProviderReference['mimeType'];
  path: string;
}

type RejectionCode = ImageProviderError['code'];

export interface ClaimedGeneration {
  action: 'process' | 'recover' | 'recover_rejection';
  claimToken: string;
  checkpoint?: ResultCheckpoint;
  rejectionCode?: RejectionCode;
  batchId: string;
  correlationId?: string;
  generationId: string;
  messageId: number;
  model: string;
  params: { aspectRatio: ImageAspectRatio; referenceIds?: string[]; resolution: ImageResolution; targetWidth?: number; targetHeight?: number };
  prompt: string;
  provider: 'openai';
  readCount: number;
  references: QueueReference[];
  sessionId: string;
  userId: string;
}

interface QueueAction {
  action: 'archive' | 'fail_unknown';
  generationId?: string;
  messageId: number;
  reason: string;
}

function env(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function parseClaim(value: unknown): ClaimedGeneration | QueueAction | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_queue_claim');
  const claim = value as Record<string, unknown>;
  if ((claim.action === 'archive' || claim.action === 'fail_unknown')
    && Number.isSafeInteger(claim.messageId)
    && typeof claim.reason === 'string') {
    return {
      action: claim.action,
      generationId: isUuid(claim.generationId) ? claim.generationId : undefined,
      messageId: claim.messageId as number,
      reason: claim.reason,
    };
  }
  const params = claim.params as Record<string, unknown> | undefined;
  const references = Array.isArray(claim.references) ? claim.references : [];
  const referenceIds = params && Array.isArray(params.referenceIds) ? params.referenceIds : [];
  if (
    (claim.action !== 'process' && claim.action !== 'recover' && claim.action !== 'recover_rejection')
    || (claim.action === 'recover_rejection' && !isRejectionCode(claim.rejectionCode))
    || !isUuid(claim.claimToken)
    || !isUuid(claim.batchId)
    || !isUuid(claim.generationId)
    || !Number.isSafeInteger(claim.messageId)
    || !Number.isSafeInteger(claim.readCount)
    || !isUuid(claim.sessionId)
    || !isUuid(claim.userId)
    || claim.provider !== 'openai'
    || !isImageModel(claim.model)
    || typeof claim.prompt !== 'string'
    || !params
    || !['1:1', '3:4', '4:3', '9:16', '16:9'].includes(String(params.aspectRatio))
    || params.resolution !== '1K'
    || !referenceIds.every(isUuid)
    || referenceIds.length > 10
    || ((params.targetWidth !== undefined || params.targetHeight !== undefined) &&
      (!Number.isInteger(params.targetWidth) || !Number.isInteger(params.targetHeight) || Number(params.targetWidth) < 1 || Number(params.targetHeight) < 1 || Number(params.targetWidth) > 8192 || Number(params.targetHeight) > 8192))
  ) throw new Error('invalid_queue_claim');

  const parsedReferences = references.map((value): QueueReference => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_queue_reference');
    const reference = value as Record<string, unknown>;
    if (
      !isUuid(reference.id)
      || reference.bucket !== 'uploads'
      || typeof reference.path !== 'string'
      || !['image/jpeg', 'image/png', 'image/webp'].includes(String(reference.mimeType))
    ) throw new Error('invalid_queue_reference');
    return reference as unknown as QueueReference;
  });

  return {
    action: claim.action as ClaimedGeneration['action'],
    claimToken: claim.claimToken as string,
    checkpoint: claim.action === 'recover' ? parseCheckpoint(claim.checkpoint) : undefined,
    rejectionCode: claim.action === 'recover_rejection' ? claim.rejectionCode as RejectionCode : undefined,
    batchId: claim.batchId,
    correlationId: typeof claim.correlationId === 'string' ? claim.correlationId : undefined,
    generationId: claim.generationId,
    messageId: claim.messageId as number,
    model: claim.model,
    params: params as ClaimedGeneration['params'],
    prompt: claim.prompt,
    provider: claim.provider,
    readCount: claim.readCount as number,
    references: parsedReferences,
    sessionId: claim.sessionId,
    userId: claim.userId,
  };
}

function isRejectionCode(value: unknown): value is RejectionCode {
  return value === 'moderation' || value === 'provider_error' || value === 'provider_unavailable';
}

function base64ToBytes(value: string) {
  // Decode directly into bytes where possible, avoiding a second full image
  // string in memory while two claims share a worker.
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(value);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function rpc<T>(admin: AdminClient, name: string, input?: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, input);
  if (error) throw new Error(`rpc_failed:${name}`);
  return data as T;
}

type PreparationStage = 'provider_availability' | 'provider_configuration' | 'reference_validation' | 'canvas_lookup' | 'reference_download';

class ReferenceDownloadFailure extends Error {
  readonly storageHttpStatus?: number;

  constructor(storageError?: { message: string }) {
    super('reference_download_failed');
    const status = (storageError as { status?: unknown } | undefined)?.status;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) {
      this.storageHttpStatus = status;
    }
  }
}

function preparationDiagnostic(stage: PreparationStage, error: unknown) {
  // Only fixed categories and a bounded numeric status may reach logs. In
  // particular, never return exception text, Storage URLs or configuration values.
  const reason = error instanceof ReferenceDownloadFailure ? 'storage_download_failed'
    : error instanceof StageDeadline ? 'preparation_deadline'
      : error instanceof TypeError ? 'runtime_type_error'
        : error instanceof Error && error.message.startsWith('missing_env:') ? 'missing_environment'
          : error instanceof Error && error.message === 'reference_count_mismatch' ? 'reference_count_mismatch'
            : error instanceof Error && error.message === 'reference_download_invalid' ? 'reference_bytes_invalid'
              : error instanceof Error && error.message === 'provider_unavailable' ? 'provider_unavailable'
                : 'unexpected_error';
  return {
    stage, reason,
    ...(error instanceof ReferenceDownloadFailure && error.storageHttpStatus !== undefined
      ? { storageHttpStatus: error.storageHttpStatus } : {}),
  };
}

// The reader belongs to one invocation, never to a module or an account-wide
// cache. A claimed immutable upload can be reused by the sibling lane. Each
// consumer still checks its own deadline and lease before provider submission.
export function createReferenceReader(download: (ref: QueueReference) => Promise<Blob>, cacheBytes = 10 * 1024 * 1024) {
  const entries = new Map<string, Promise<Blob>>();
  let retained = 0;
  return (owner: string, session: string, ref: QueueReference) => {
    const key = JSON.stringify([owner, session, ref.bucket, ref.id, ref.path, ref.mimeType]);
    const existing = entries.get(key);
    if (existing) return existing;
    const pending = download(ref).then(blob => {
      if (!blob.size || blob.size > 10 * 1024 * 1024) throw new Error('reference_download_invalid');
      if (retained + blob.size <= cacheBytes) retained += blob.size;
      else entries.delete(key);
      return blob;
    }).catch(error => {
      entries.delete(key);
      throw error;
    });
    entries.set(key, pending);
    return pending;
  };
}

export function invocationReferenceReader(admin: AdminClient) {
  return createReferenceReader(async reference => {
    const { data, error } = await admin.storage.from(reference.bucket).download(reference.path);
    if (error || !data) throw new ReferenceDownloadFailure(error ?? undefined);
    return data;
  });
}

async function downloadReferences(read: ReturnType<typeof createReferenceReader>, claim: ClaimedGeneration, signal: AbortSignal) {
  const { references } = claim;
  const downloaded: ProviderReference[] = [];
  async function download(reference: QueueReference): Promise<ProviderReference> {
    signal.throwIfAborted();
    const file = await read(claim.userId, claim.sessionId, reference);
    signal.throwIfAborted();
    return { file, mimeType: reference.mimeType };
  }
  for (let index = 0; index < references.length; index += 2) {
    downloaded.push(...await Promise.all(references.slice(index,index+2).map(download)));
  }
  return downloaded;
}

export function providerConfiguration(provider: ClaimedGeneration['provider'], model: string) {
  const override = Deno.env.get('ZIMAGE_OPENAI_ENABLED');
  if (provider !== 'openai' || !isImageModel(model) || (override !== undefined && override !== 'true')) {
    throw new Error('provider_unavailable');
  }
  return { apiKey: env('OPENAI_API_KEY'), model };
}

// An exception before response headers is a diagnostic only. Even a timeout
// or disconnect cannot tell us whether the provider accepted this request.
function transportHint(error: unknown) {
  try {
    const e = error as { name?: unknown; code?: unknown; cause?: { code?: unknown } } | null;
    if (e?.name === 'AbortError') return 'aborted';
    if (e?.name === 'TimeoutError') return 'timeout';
    switch (e?.code ?? e?.cause?.code) {
      case 'ABORT_ERR': case 'UND_ERR_ABORTED': return 'aborted';
      case 'ENOTFOUND': case 'EAI_AGAIN': return 'dns';
      case 'ETIMEDOUT': case 'UND_ERR_CONNECT_TIMEOUT': case 'UND_ERR_HEADERS_TIMEOUT': return 'timeout';
      case 'ECONNRESET': case 'ECONNREFUSED': case 'EPIPE': case 'ENETUNREACH': case 'EHOSTUNREACH':
      case 'UND_ERR_SOCKET': case 'UND_ERR_CLOSED': return 'connection';
      case 'CERT_HAS_EXPIRED': case 'ERR_TLS_CERT_ALTNAME_INVALID': case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY': return 'tls';
    }
  } catch { /* Error properties can be throwing accessors. */ }
  return 'transport';
}

type Canvas = ProviderImageInput['canvas'];
async function callProvider(claim: ClaimedGeneration, references: ProviderReference[], signal?: AbortSignal, canvas?: Canvas) {
  const configuration = providerConfiguration(claim.provider, claim.model);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    const input = {
      aspectRatio: claim.params.aspectRatio,
      model: configuration.model,
      prompt: claim.prompt,
      references,
      canvas,
      targetWidth: claim.params.targetWidth,
      targetHeight: claim.params.targetHeight,
      resolution: claim.params.resolution,
    };
    // The server-issued generation UUID is known even if the body never arrives.
    // Log headers before streaming, without the prompt, user, token or response.
    const tracedFetch: typeof fetch = async (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set('x-client-request-id', claim.generationId);
      // Correlate the invocation even if the worker exits before receiving any
      // headers. This marks intent only. It does not prove provider acceptance.
      console.log(JSON.stringify({ action: 'image_dispatch_intent', generationId: claim.generationId }));
      let response: Response;
      try {
        response = await fetch(url, { ...init, headers });
      } catch (error) {
        try {
          console.log(JSON.stringify({
            action: 'image_before_headers_error', generationId: claim.generationId, kind: transportHint(error),
          }));
        } catch { /* The observer must never replace the original failure. */ }
        throw error;
      }
      const requestId = response.headers.get('x-request-id');
      console.log(JSON.stringify({
        action: 'image_response_headers', generationId: claim.generationId, status: response.status,
        providerRequestId: requestId && /^req_[a-z0-9_-]{1,128}$/i.test(requestId) ? requestId : undefined,
      }));
      return response;
    };
    return await generateOpenAiImage(input, configuration.apiKey, tracedFetch,
      signal ? AbortSignal.any([signal, controller.signal]) : controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

export interface ResultCheckpoint extends ProviderImageResult { storagePath: string }

function parseCheckpoint(value: unknown): ResultCheckpoint {
  if (!value || typeof value !== 'object') throw new Error('invalid_result_checkpoint');
  const result = value as ResultCheckpoint;
  if (typeof result.storagePath !== 'string' || !result.storagePath
    || typeof result.bytesBase64 !== 'string'
    || !['image/jpeg', 'image/png', 'image/webp'].includes(result.mimeType)) throw new Error('invalid_result_checkpoint');
  return result;
}

class LeaseLost extends Error {}
class CheckpointYield extends LeaseLost {}
class StageDeadline extends Error {}

// Free workers live for at most 150 seconds, possibly across multiple requests.
// These request budgets leave startup/control headroom; durable SQL state remains
// authoritative if the platform terminates an older worker earlier than this.
const EXECUTION_MS = 120_000;
const PREPARATION_MS = 20_000;
const PROVIDER_MS = 90_000;
const UPLOAD_RESERVE_MS = 20_000;

async function withinStage<T>(operation: (signal: AbortSignal) => Promise<T>, milliseconds: number, parent: AbortSignal): Promise<T> {
  if (parent.aborted) throw new LeaseLost('generation_deadline');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: () => void = () => {};
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new StageDeadline('generation_stage_deadline'));
    }, milliseconds);
  });
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(new LeaseLost('generation_deadline'));
    parent.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const work = Promise.resolve().then(() => {
      if (parent.aborted) throw new LeaseLost('generation_deadline');
      return operation(AbortSignal.any([parent, controller.signal]));
    });
    return await Promise.race([work, expired, cancelled]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', onAbort);
  }
}

// A late claim response may have acquired a lease, but is never processed by this
// invocation. The queue can reclaim it under the same token-fenced state machine.
export async function generationQueueRpc<T>(admin: AdminClient, name: 'claim_image_generation' | 'archive_image_message', input?: Record<string, unknown>): Promise<T> {
  return withinStage(() => rpc<T>(admin, name, input), 10_000, new AbortController().signal);
}

export interface GenerationDependencies {
  callProvider?: typeof callProvider;
  resolveGeometry?(claim: ClaimedGeneration, signal: AbortSignal): Promise<Canvas>;
}
// Only bounded numerical observations and fixed categories enter stage logs.
// A provider response or checkpoint attempt is not a settlement receipt.
export type GenerationTimings = {
  prepareMs?: number; providerMs?: number; totalMs?: number;
  stage?: 'lease'|'prepare'|'provider'|'received'|'checkpoint'|'upload'|'finalize'|'completed'|'reconcile'|'rejected';
  readCount?: number; recovery?: ClaimedGeneration['action']; receipt?:boolean;
  size?: 'under_1MiB'|'1_to_4MiB'|'4_to_12MiB'|'over_12MiB';
  checkpointMs?: number; uploadMs?: number; completionMs?: number;
  checkpointAttempts?:number; uploadAttempts?:number; completionAttempts?:number;
};

// Every invocation, including recovery, uses the same fenced state machine. A
// checkpoint contains bytes as well as the upload intent, so a process crash on
// either side of Storage never requires buying a second provider result.
export async function processClaim(
  admin: AdminClient, claim: ClaimedGeneration, dependencies: GenerationDependencies = {},
  read = invocationReferenceReader(admin), timings?: GenerationTimings,
) {
  const controller = new AbortController();
  const startedAt = performance.now();
  const elapsed=(since:number)=>Math.round(performance.now()-since);
  const mark=(stage:GenerationTimings['stage'])=>{if(timings)timings.stage=stage;};
  if(timings){
    timings.readCount=claim.readCount;
    if(claim.action!=='process') timings.recovery=claim.action;
  }
  mark('lease');
  let stopped = false;
  let renewal: Promise<void> | undefined;
  const step = async (operation: string, payload: Record<string, unknown> = {}) => {
    if (stopped) throw new LeaseLost('generation_lease_lost');
    const data = await rpc<{ accepted: boolean }>(admin, 'generation_worker_step', {
      p_generation_id: claim.generationId, p_claim_token: claim.claimToken,
      p_operation: operation, p_payload: payload,
    });
    if (stopped) throw new LeaseLost('generation_lease_lost');
    if (!data.accepted) throw new LeaseLost('generation_lease_lost');
  };
  // Bounds downloads, provider work and uploads together, including hung SDK calls.
  const deadline = setTimeout(() => { stopped = true; controller.abort(); }, EXECUTION_MS);
  const bounded = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (controller.signal.aborted) throw new LeaseLost('generation_deadline');
    let abort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(new LeaseLost('generation_deadline'));
      controller.signal.addEventListener('abort', abort, { once: true });
    });
    try {
      const work = Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new LeaseLost('generation_deadline');
        return operation();
      });
      return await Promise.race([work, cancelled]);
    }
    finally { controller.signal.removeEventListener('abort', abort); }
  };
  const retry = async (operation: () => Promise<void>) => {
    for (let attempt = 0; ; attempt++) {
      try { await bounded(operation); return; }
      catch (error) {
        if (error instanceof LeaseLost || attempt >= 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
  };
  // Only replay fenced SQL writes. The provider call and the transition to
  // submitted are single-shot. An explicit fence rejection stops immediately.
  const timer = setInterval(() => {
    if (renewal || stopped) return;
    renewal = retry(() => step('renew')).catch(() => {
      stopped = true; controller.abort();
    }).finally(() => { renewal = undefined; });
  }, 25_000);
  const reconcile = async (code: string) => {
    mark('reconcile');
    await retry(() => step('unknown', {
      code: 'provider_reconciliation_required', messageId: claim.messageId, outcome: 'unknown',
    }));
    return { action: 'reconcile', code };
  };
  try {
    await retry(() => step('renew'));
    if (claim.action === 'recover_rejection') {
      mark('rejected');
      if (!isRejectionCode(claim.rejectionCode)) throw new Error('invalid_rejection_checkpoint');
      await retry(() => step('fail', { code: claim.rejectionCode, messageId: claim.messageId, outcome: 'rejected' }));
      return { action: 'failed', code: claim.rejectionCode };
    }
    let checkpoint = claim.checkpoint;
    let decoded: Uint8Array | undefined;
    if (claim.action !== 'recover') {
      mark('prepare');
      const send = dependencies.callProvider ?? callProvider;
      let references: ProviderReference[];
      let canvas: Canvas;
      let preparationStage: PreparationStage = 'provider_availability';
      try {
        references = await bounded(() => withinStage(async (signal) => {
          const available = await rpc<boolean>(admin, 'assert_chat_provider_available', { p_provider: claim.provider });
          signal.throwIfAborted();
          if (!available) throw new Error('provider_unavailable');
          preparationStage = 'provider_configuration';
          if (send === callProvider) providerConfiguration(claim.provider, claim.model);
          preparationStage = 'reference_validation';
          if ((claim.params.referenceIds?.length ?? 0) !== claim.references.length) throw new Error('reference_count_mismatch');
          if (dependencies.resolveGeometry) {
            preparationStage = 'canvas_lookup';
            canvas = await dependencies.resolveGeometry(claim, signal);
            signal.throwIfAborted();
          }
          preparationStage = 'reference_download';
          return downloadReferences(read, claim, signal);
        }, PREPARATION_MS, controller.signal));
      } catch (error) {
        if (error instanceof LeaseLost) throw error;
        const diagnostic = preparationDiagnostic(preparationStage, error);
        const code = diagnostic.stage === 'canvas_lookup' || (error instanceof Error &&
          (error.message.startsWith('missing_env:') || error.message.includes('provider')))
          ? 'provider_unavailable' : 'reference_download_failed';
        await bounded(() => step(claim.readCount < 5 ? 'retry' : 'fail', { code, messageId: claim.messageId }));
        return { action: claim.readCount < 5 ? 'retry' : 'failed', code,
          preparation: diagnostic };
      }
      await bounded(() => step('submitted'));
      mark('provider');
      const providerStart = performance.now();
      if (timings) timings.prepareMs = Math.round(providerStart - startedAt);
      let result: ProviderImageResult;
      try { result = await bounded(() => withinStage(signal => send(claim, references, signal, canvas), PROVIDER_MS, controller.signal)); }
      catch (error) {
        if (error instanceof LeaseLost) throw error;
        const known = error instanceof ImageProviderError && error.outcome === 'rejected';
        if (known) {
          mark('rejected');
          // Persist the provider fact separately from finalization. Audit and
          // settlement can then be retried after a crash without resubmitting.
          await retry(() => step('checkpoint_rejection', { code: error.code, outcome: 'rejected' }));
          await retry(() => step('fail', { code: error.code, messageId: claim.messageId, outcome: 'rejected' }));
          return { action: 'failed', code: error.code };
        }
        return await reconcile('provider_reconciliation_required');
      }
      mark('received');
      if (timings) {
        timings.providerMs = elapsed(providerStart);
        timings.receipt=!!result.providerRequestId;
      }
      try { decoded = base64ToBytes(result.bytesBase64); }
      catch { return await reconcile('provider_image_encoding_invalid'); }
      if (decoded.length === 0 || decoded.length > 30 * 1024 * 1024) {
        return await reconcile('provider_image_size_invalid');
      }
      const extension = result.mimeType === 'image/jpeg' ? 'jpg' : result.mimeType.split('/')[1];
      checkpoint = { ...result, storagePath: `${claim.userId}/${claim.sessionId}/${claim.generationId}/${claim.claimToken}.${extension}` };
      if (timings) {
        const mb=decoded.length/1048576;
        timings.size=mb<1?'under_1MiB':mb<4?'1_to_4MiB':mb<12?'4_to_12MiB':'over_12MiB';
      }
      const start=performance.now();
      mark('checkpoint');
      try{
        await retry(() => {
          if(timings)timings.checkpointAttempts=(timings.checkpointAttempts??0)+1;
          return step('checkpoint', { ...checkpoint });
        });
      }finally{ if(timings)timings.checkpointMs=elapsed(start); }
    }
    if (!checkpoint) throw new Error('missing_result_checkpoint');
    const saved = checkpoint;
    if (performance.now() - startedAt > EXECUTION_MS - UPLOAD_RESERVE_MS) {
      return { action: 'deferred', code: 'generation_checkpoint_saved' };
    }
    const uploadStart=performance.now();
    mark('upload');
    await retry(async () => {
      // Validate the token immediately before each upload. If deletion races
      // after this check, the durable path/tombstone sweep still compensates it.
      await step('renew');
      if (performance.now() - startedAt > EXECUTION_MS - UPLOAD_RESERVE_MS) throw new CheckpointYield();
      decoded ??= base64ToBytes(saved.bytesBase64);
      if (timings) timings.uploadAttempts=(timings.uploadAttempts??0)+1;
      const { error } = await admin.storage.from('generated').upload(saved.storagePath, decoded, {
        cacheControl: '31536000', contentType: saved.mimeType, upsert: true,
      });
      if (error) throw new Error('result_storage_failed');
    });
    await retry(() => step('uploaded'));
    if(timings)timings.uploadMs=elapsed(uploadStart);
    const commitStart=performance.now();
    mark('finalize');
    try{
      await retry(() => {
        if(timings)timings.completionAttempts=(timings.completionAttempts??0)+1;
        return step('complete', { messageId: claim.messageId });
      });
    }finally{ if(timings)timings.completionMs=elapsed(commitStart); }
    mark('completed');
    return { action: 'completed' };
  } catch (error) {
    if (error instanceof CheckpointYield) return { action: 'deferred', code: 'generation_checkpoint_saved' };
    if (error instanceof LeaseLost) return { action: 'deferred', code: 'generation_lease_lost' };
    // Never turn a checkpoint/Storage/completion transport failure into failed.
    // The visible queue message reclaims its durable checkpoint after lease expiry.
    return { action: 'deferred', code: 'generation_recovery_pending' };
  } finally {
    if(timings)timings.totalMs=elapsed(startedAt);
    clearInterval(timer); clearTimeout(deadline);
    stopped = true; controller.abort();
  }
}
