import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiRouteError } from '../api-error';

// Authorized proofs, apparel exports and quick sets may share source bytes after verifying
// membership, the selected generation and asset lifetime on each request.
// No permissions, URLs, crops or user-provided keys are cached.
const maxBytes = 20 * 1024 * 1024;
const ttl = 90_000;
const recent = new Map<string, { bytes: Uint8Array; until: number; timer: ReturnType<typeof setTimeout> }>();
const pending = new Map<string, Promise<Uint8Array>>();
let retained = 0;

function forget(key: string) {
  const hit = recent.get(key);
  if (!hit) return;
  retained -= hit.bytes.byteLength;
  clearTimeout(hit.timer);
  recent.delete(key);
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
    if (!bytes.byteLength || bytes.byteLength > maxBytes) return bytes;
    while (recent.size && (recent.size >= 12 || retained + bytes.byteLength > maxBytes)) {
      forget(recent.keys().next().value!);
    }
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

async function readSource(admin: SupabaseClient, path: string, signal: AbortSignal, progress?: () => void) {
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
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
