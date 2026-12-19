import { libraryPageSchema, libraryQuerySchema } from '@zimage/domain';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { creationLibrary } from '@/server/commerce/creation-library';
import { executeRoute, requireVerifiedUserId } from '@/server/route-context';

export function GET(request: Request) {
  return executeRoute(async () => {
    const client = await createSupabaseServerClient();
    const userId = await requireVerifiedUserId(client);
    const input = libraryQuerySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const result = await creationLibrary(client, userId, input);
    return Response.json(libraryPageSchema.parse(result), {
      headers: { 'cache-control': 'private, no-store' },
    });
  });
}
