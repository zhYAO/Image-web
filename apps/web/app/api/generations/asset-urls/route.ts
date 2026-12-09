import { assetUrlBatchRequestSchema, assetUrlBatchResponseSchema } from '@zimage/domain';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { assertTrustedOrigin, executeRoute, readJson, requireVerifiedUserId } from '@/server/route-context';
import { ApiRouteError } from '@/server/api-error';

export function POST(request: Request) {
  return executeRoute(async () => {
    assertTrustedOrigin(request);
    const client = await createSupabaseServerClient();
    const userId = await requireVerifiedUserId(client);
    const { ids } = assetUrlBatchRequestSchema.parse(await readJson(request));
    const { data, error } = await client.from('generations')
      .select('id,status,asset_status,asset_expires_at,storage_bucket,storage_path,generation_batches!inner(user_id,sessions!inner(user_id,status))')
      .in('id', ids).eq('generation_batches.user_id', userId)
      .eq('generation_batches.sessions.user_id', userId).eq('generation_batches.sessions.status', 'active');
    if (error) throw new ApiRouteError({ status: 503, code: 'network', message: '图片暂时无法读取。', retryable: true });
    const byId = new Map(data.map(row => [row.id, row]));
    const now = Date.now();
    const expired = (row: typeof data[number]) => row.asset_status === 'expired' ||
      Boolean(row.asset_expires_at && Date.parse(row.asset_expires_at) <= now);
    const paths = data.filter(row => !expired(row) && row.status === 'succeeded' &&
      row.asset_status === 'active' && row.storage_bucket === 'generated').flatMap(row => row.storage_path ? [row.storage_path] : []);
    const signed = paths.length ? await createSupabaseAdminClient().storage.from('generated').createSignedUrls(paths, 60) : null;
    const urls = new Map(signed?.data?.map(item => [item.path, item.signedUrl]));
    return Response.json(assetUrlBatchResponseSchema.parse(ids.map(generationId => {
      const row = byId.get(generationId);
      if (!row) return { generationId, error: 'not_found' };
      if (expired(row)) return { generationId, error: 'asset_expired' };
      if (row.status !== 'succeeded' || row.asset_status !== 'active' || row.storage_bucket !== 'generated' || !row.storage_path) return { generationId, error: 'conflict' };
      const url = urls.get(row.storage_path);
      return url ? { generationId, url, expiresAt: new Date(now+60_000).toISOString() } : { generationId, error: 'network' };
    })));
  });
}
