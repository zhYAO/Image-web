import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiRouteError } from '../api-error';
import { imageCapacityError, requireImageCapacity } from '../native/image-tool';

// Authorized proofs, apparel exports and quick sets may share source bytes after verifying
// membership, the selected generation and asset lifetime on each request.
// No permissions, access links or request IDs are cached.
const maxBytes = 20 * 1024 * 1024;
// On the shared host limit retained bytes independently of the maximum
// readable object. Large originals can still be read and used in full.
const cacheLimit = () =>
  process.env.ZIMAGE_BACKEND === 'native' && process.env.ZIMAGE_NATIVE_API_MIB
    ? 8 * 1024 * 1024
    : maxBytes;
const ttl = 90_000;
const recent = new Map<string, { bytes: Uint8Array; until: number; timer: ReturnType<typeof setTimeout> }>();
const pending = new Map<string, Promise<Uint8Array>>();
let retained = 0;

type PaintedProof = Awaited<ReturnType<typeof import('./commerce-export').renderCommerceImage>>;
type Proof = {
  source: Uint8Array;
  key: string;
  image: PaintedProof;
  until: number;
  timer: ReturnType<typeof setTimeout>;
};
let proof: Proof | undefined;
const painting = new WeakMap<Uint8Array, Map<string, Promise<PaintedProof>>>();

function dropProof() {
  if (!proof) return;
  retained -= proof.image.bytes.byteLength;
  clearTimeout(proof.timer);
  proof = undefined;
}

// Call only after authorization and selection checks. A shared source is
// scoped to the owner, task, generation and path. A replaced or evicted
// source cannot repopulate this cache from a late completion.
export async function renderDeliveryProof(
  source: Uint8Array, key: string, paint: () => Promise<PaintedProof>,
): Promise<PaintedProof> {
  if (process.env.ZIMAGE_BACKEND !== 'native') return paint();
  const entry = [...recent.values()].find(e => e.bytes === source);
  if (entry ? entry.until <= Date.now() : cacheLimit() === maxBytes) return paint();
  if (proof && proof.until <= Date.now()) dropProof();
  if (proof?.source === source && proof.key === key) return proof.image;
  const active = painting.get(source) ?? new Map<string, Promise<PaintedProof>>();
  const matching = active.get(key);
  if (matching) return matching;
  // Publish the in-flight entry before starting a synchronous memory
  // check, which may itself release idle source entries.
  const result = Promise.resolve().then(paint);
  active.set(key, result);
  painting.set(source, active);
  try {
    const image = await result;
    const duration = entry ? Math.min(8000, entry.until - Date.now()) : 0;
    const size = image.bytes.byteLength;
    if (painting.get(source) === active && duration > 0 && size > 0 && size <= 4 * 1024 * 1024) {
      dropProof();
      const limit = cacheLimit();
      if (retained + size <= limit ||
          (limit < maxBytes && source.byteLength + size <= limit && evictIdle(limit - size, false, source))) {
        const timer = setTimeout(dropProof, duration);
        timer.unref?.();
        proof = { source, key, image, until: Date.now() + duration, timer };
        retained += size;
      }
    }
    return image;
  } finally {
    active.delete(key);
    if (!active.size && painting.get(source) === active) painting.delete(source);
  }
}

function forget(key: string) {
  const hit = recent.get(key);
  if (!hit) return;
  if (proof?.source === hit.bytes) dropProof();
  painting.delete(hit.bytes);
  retained -= hit.bytes.byteLength;
  clearTimeout(hit.timer);
  recent.delete(key);
}

// A live render owns its source until its finally block has run. Losing
// that entry during a sibling transfer would also lose in-flight deduping.
function evictIdle(target: number, adding: boolean, current?: Uint8Array) {
  for (const [key, hit] of recent) {
    if (retained <= target && (!adding || recent.size < 12)) break;
    if (hit.bytes !== current && !painting.has(hit.bytes)) forget(key);
  }
  return retained <= target && (!adding || recent.size < 12);
}

export function releaseIdleDeliverySources(current: Uint8Array) {
  dropProof();
  evictIdle(0, false, current);
}

// A transport can succeed with an unreadable object. Only evict the exact
// bytes that failed validation, never a newer read under the same key.
export function discardDeliverySource(bytes: Uint8Array) {
  for (const [key, entry] of recent) {
    if (entry.bytes === bytes) {
      forget(key);
      return;
    }
  }
}

export async function readDeliverySource(admin: SupabaseClient, path: string, owner: string, task: string, generation: string, readUntil?: number) {
  const budget = readUntil === undefined ? undefined : remainingTime(readUntil);
  const key = JSON.stringify([owner, task, generation, path]);
  const hit = recent.get(key);
  if (hit && hit.until > Date.now()) return hit.bytes;
  if (hit) forget(key);
  const inflight = pending.get(key);
  if (inflight) {
    if (budget === undefined) return inflight;
    // A ZIP may have spent most of its budget on earlier photos. Only stop
    // this wait, since a concurrent preview still needs the shared transfer.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(stalledPhoto()), budget);
    });
    try {
      return await Promise.race([inflight, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
  const read = downloadExportSource(admin, path, readUntil);
  if (pending.size >= 12) return read;
  pending.set(key, read);
  try {
    const bytes = await read;
    const limit = cacheLimit();
    if (!bytes.byteLength || bytes.byteLength > limit) return bytes;
    if (retained + bytes.byteLength > limit) dropProof();
    if (!evictIdle(limit - bytes.byteLength, true)) return bytes;
    const timer = setTimeout(() => forget(key), ttl);
    timer.unref?.();
    recent.set(key, { bytes, until: Date.now() + ttl, timer });
    retained += bytes.byteLength;
    return bytes;
  } finally {
    pending.delete(key);
  }
}

function stalledPhoto() {
  return new ApiRouteError({
    status: 503, code: 'network', retryable: true,
    message: '成品原图读取超时，请在原任务重新载入或下载，无需重新生成。',
  });
}

function remainingTime(readUntil: number) {
  const remaining = Math.min(90_000, readUntil - Date.now());
  if (!(remaining > 0)) throw stalledPhoto();
  return remaining;
}

// A large photo can still be making progress after 20s. Keep the stall
// threshold and cap the entire transfer, including waits for response headers.
export async function downloadExportSource(admin: SupabaseClient, path: string, readUntil?: number) {
  if (readUntil === undefined) return readSource(admin, path, AbortSignal.timeout(20_000));
  const remaining = remainingTime(readUntil);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const deadline = setTimeout(stop, remaining);
  let idle = setTimeout(stop, 20_000);
  try {
    return await readSource(admin, path, controller.signal, () => {
      clearTimeout(idle);
      idle = setTimeout(stop, 20_000);
    });
  } catch (error) {
    if (controller.signal.aborted) throw stalledPhoto();
    throw error;
  } finally {
    clearTimeout(idle);
    clearTimeout(deadline);
  }
}

// Different route bundles can open originals concurrently, even though the
// later render is serial. Share only the reader count and bounded queue.
// Cached and coalesced reads above never acquire a second slot.
type Readers = { active: number; waiting: (() => void)[] };
const shared = globalThis as typeof globalThis & { __zimageOriginalReads?: Readers };
const readers: Readers = (shared.__zimageOriginalReads ??= { active: 0, waiting: [] });

function waitForReader(signal: AbortSignal) {
  if (readers.waiting.length >= 6) throw imageCapacityError();
  return new Promise<void>((resolve, reject) => {
    function resume() {
      signal.removeEventListener('abort', cancel);
      resolve();
    }
    function cancel() {
      const i = readers.waiting.indexOf(resume);
      if (i >= 0) readers.waiting.splice(i, 1);
      reject(stalledPhoto());
    }
    readers.waiting.push(resume);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function readSource(admin: SupabaseClient, path: string, signal: AbortSignal, progress?: () => void) {
  const managed = process.env.ZIMAGE_BACKEND === 'native' && !!process.env.ZIMAGE_NATIVE_API_MIB;
  if (!managed) return readChunks(admin, path, signal, false, progress);
  if (signal.aborted) throw stalledPhoto();
  if (readers.active >= 2) await waitForReader(signal);
  else readers.active++;
  try {
    // The timer can expire while this reader is being resumed.
    if (signal.aborted) throw stalledPhoto();
    requireImageCapacity(4);
    return await readChunks(admin, path, signal, true, progress);
  } finally {
    const next = readers.waiting.shift();
    if (next) next();
    else readers.active--;
  }
}

async function readChunks(
  admin: SupabaseClient,
  path: string,
  signal: AbortSignal,
  managed: boolean,
  progress?: () => void,
) {
  const { data, error } = await admin.storage.from('generated').download(path, {}, { signal }).asStream();
  if (error || !data) throw new Error('source_unavailable');
  const reader = data.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (!part.value.byteLength) continue;
      progress?.();
      size += part.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('source_too_large');
      }
      if (managed && (size >>> 20) !== ((size - part.value.byteLength) >>> 20)) {
        // Retain space for the final contiguous copy even on a large batch.
        try { requireImageCapacity(3 + Math.ceil(size / 1048576)); } catch (failure) {
          await reader.cancel().catch(() => undefined);
          throw failure;
        }
      }
      chunks.push(part.value);
    }
    // A short final chunk may not cross a MiB boundary. Check after the
    // last asynchronous read, immediately before copying every original.
    if (managed && size > 0) requireImageCapacity(3 + Math.ceil(size / 1048576));
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
