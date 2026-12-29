import type { SupabaseClient } from '@supabase/supabase-js';

// Authorized proofs and quick sets may share source bytes after verifying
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

export async function readDeliverySource(admin: SupabaseClient, path: string, owner: string, task: string, generation: string) {
  const key = JSON.stringify([owner, task, generation, path]);
  const hit = recent.get(key);
  if (hit && hit.until > Date.now()) return hit.bytes;
  if (hit) forget(key);
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const read = downloadExportSource(admin, path);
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

export async function downloadExportSource(admin: SupabaseClient, path: string) {
  const { data, error } = await admin.storage.from('generated')
    .download(path, {}, { signal: AbortSignal.timeout(20_000) }).asStream();
  if (error || !data) throw new Error('source_unavailable');
  const reader = data.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 20 * 1024 * 1024) {
        await reader.cancel().catch(() => undefined);
        throw new Error('source_too_large');
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
