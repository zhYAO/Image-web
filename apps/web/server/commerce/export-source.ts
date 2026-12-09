import type { SupabaseClient } from '@supabase/supabase-js';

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
