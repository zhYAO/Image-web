import { TemporaryImageCache } from '@/gateways/temporary-image-cache';
import type { Database } from '@/lib/supabase/database.generated';

type Upload = Database['public']['Tables']['reference_uploads']['Row'];
type ObjectKey = Pick<Upload, 'user_id' | 'session_id' | 'id' | 'storage_path' | 'mime_type' | 'size_bytes'>;
type Authorized = ObjectKey & Pick<Upload, 'status' | 'write_state' | 'storage_bucket' | 'upload_expires_at'>;

// Next.js may load route modules independently. Share only successfully
// finalized, create-only files inside this process, never an access decision.
const shared = globalThis as typeof globalThis & { __zimageUploadedFiles?: TemporaryImageCache };
const files = shared.__zimageUploadedFiles ??= new TemporaryImageCache(12, 12 * 1024 * 1024, 90_000);
const key = (row: ObjectKey) => JSON.stringify([
  row.user_id, row.session_id, row.id, row.storage_path, row.mime_type, row.size_bytes,
]);

export function rememberUpload(row: ObjectKey & Pick<Upload, 'upload_expires_at'>, file: File) {
  // Native files are already local. Rely on the OS page cache instead of
  // pinning duplicate uploads in the Next.js heap on a small server.
  if (process.env.ZIMAGE_BACKEND === 'native') return;
  if (row.mime_type === file.type && row.size_bytes === file.size)
    files.put(key(row), file, Date.parse(row.upload_expires_at));
}

// Call only after fresh membership, session and upload checks. A cold
// process, replacement, or miss follows the normal Storage read path.
export function recentlyUploaded(row: Authorized) {
  if (row.status !== 'active' || row.write_state !== 'ready' || row.storage_bucket !== 'uploads' ||
    !(Date.parse(row.upload_expires_at) > Date.now())) return;
  return files.get(key(row));
}
