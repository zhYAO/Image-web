import type { SupabaseClient } from '@supabase/supabase-js';
import { freeImages, type LibraryPage, type LibraryQuery } from '@zimage/domain';
import { ApiRouteError } from '@/server/api-error';

const PAGE_SIZE = 48;
function unavailable() {
  return new ApiRouteError({
    code: 'service_not_ready',
    status: 503,
    retryable: true,
    message: '记录暂时无法加载，请稍后重试。',
  });
}

/** Use the signed-in client's RLS on every relation. Only return IDs, dates and
 * availability. A generation may share its session with a commerce task.
 * A failed ownership query must never make a paid output appear in both tabs. */
export async function creationLibrary(
  client: SupabaseClient,
  userId: string,
  { kind, after }: LibraryQuery,
): Promise<LibraryPage> {
  if (kind === 'tasks') {
    let query = client
      .from('commerce_tasks')
      .select(
        'id,session_id,revision,updated_at,sessions!inner(status),revisions:commerce_revisions(revision,version:plan->editor->>version)',
      )
      .eq('user_id', userId)
      .eq('sessions.status', 'active')
      .eq('archived', false)
      .order('id')
      .limit(PAGE_SIZE + 1);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error || !data) throw unavailable();
    const page = data.slice(0, PAGE_SIZE);
    return {
      kind,
      tasks: page
        .filter((t) => t.revisions.some((r) => r.revision === t.revision && r.version === '1'))
        .map((t) => ({ id: t.id, sessionId: t.session_id, updatedAt: t.updated_at })),
      next: data.length > PAGE_SIZE ? page.at(-1)?.id : undefined,
    };
  }

  let query = client
    .from('generation_batches')
    .select(
      'id,session_id,created_at,sessions!inner(status),assets:generations!generations_batch_id_fkey(id,status,asset_status,asset_expires_at,created_at)',
    )
    .eq('user_id', userId)
    .eq('sessions.status', 'active')
    .order('id')
    .limit(PAGE_SIZE + 1);
  if (after) query = query.gt('id', after);
  const { data, error } = await query;
  if (error || !data) throw unavailable();
  const page = data.slice(0, PAGE_SIZE);
  const now = Date.now();
  const batches = page
    .map((b) => ({
      sessionId: b.session_id,
      id: b.id,
      createdAt: b.created_at,
      images: b.assets
        .filter((i) => i.status === 'succeeded')
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((i) => ({
          id: i.id,
          expired:
            i.asset_status !== 'active' || !i.asset_expires_at || Date.parse(i.asset_expires_at) <= now,
          expiresAt: i.asset_expires_at ?? undefined,
        })),
    }))
    .filter((batch) => batch.images.length);

  const lookup = async (key: 'batch_id' | 'generation_id', ids: string[]) => {
    // Bound URL length even when a session has many generations.
    const owned: { batchId: string; generationId: string }[] = [];
    for (let start = 0; start < ids.length; start += 96) {
      const { data, error } = await client
        .from('commerce_run_items')
        .select('batch_id,generation_id')
        .in(key, ids.slice(start, start + 96));
      if (error || !data) throw unavailable();
      owned.push(...data.map((row) => ({ batchId: row.batch_id, generationId: row.generation_id })));
    }
    return owned;
  };
  const [byBatch, byImage] = await Promise.all([
    lookup(
      'batch_id',
      batches.map((b) => b.id),
    ),
    lookup(
      'generation_id',
      batches.flatMap((b) => b.images.map((i) => i.id)),
    ),
  ]);
  return {
    kind,
    batches: freeImages(batches, [...byBatch, ...byImage]),
    next: data.length > PAGE_SIZE ? page.at(-1)?.id : undefined,
  };
}
