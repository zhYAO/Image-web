import { createSupabaseServerClient } from '@/lib/supabase/server';
import { executeRoute, requireVerifiedUserId } from '@/server/route-context';
import { retouchAccess } from '@/server/commerce/commerce-rollout';

export async function GET() {
  return executeRoute(async () => {
    const client = await createSupabaseServerClient();
    const owner = await requireVerifiedUserId(client);
    return Response.json(retouchAccess(owner), { headers: { 'cache-control': 'private, no-store' } });
  });
}
