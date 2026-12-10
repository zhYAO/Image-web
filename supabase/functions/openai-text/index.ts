import type { RelayDatabase } from '../_shared/relay-database.ts';
import { withSupabase } from '@supabase/server';
import { handleOpenAiText } from '../_shared/openai-text-relay.ts';

export default {
  fetch: withSupabase<RelayDatabase>({ auth: ['secret'] }, async (request, context) =>
    handleOpenAiText(request, {
      authorized: true,
      admin: context.supabaseAdmin,
      env: (name) => Deno.env.get(name),
      fetcher: fetch,
    })),
};
