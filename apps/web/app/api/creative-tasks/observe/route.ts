import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { assertTrustedOrigin, executeRoute, readJson, requireVerifiedUserId } from '@/server/route-context';
import { ApiRouteError } from '@/server/api-error';
import { observeOwnedSample } from '@/server/commerce-analysis/sample';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  return executeRoute(async () => {
    assertTrustedOrigin(request);
    const client = await createSupabaseServerClient();
    const owner = await requireVerifiedUserId(client);
    if (process.env.ZIMAGE_COMMERCE_OBSERVE_ENABLED === 'false')
      throw new ApiRouteError({
        status: 503,
        code: 'service_not_ready',
        retryable: true,
        message: '图片观察暂时暂停，可改用手工策划。',
      });
    const history = request.headers.get('X-ZImage-Study-History');
    const report = await observeOwnedSample(
      createSupabaseAdminClient(),
      owner,
      await readJson(request),
      client,
      history === '1' || history === '2',
      history === '2',
      request.headers.get('X-ZImage-Rim-Observation') === '1',
      request.headers.get('X-ZImage-Adjacent-Rooms') === '1',
    );
    return Response.json(report, { headers: { 'cache-control': 'private, no-store' } });
  });
}
