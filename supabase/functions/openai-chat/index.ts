import type { RelayDatabase } from '../_shared/relay-database.ts';
import { withSupabase } from '@supabase/server';
import { handleOpenAIChat } from '../_shared/openai-chat-relay.ts';
import { activeChatModel, relayEnvironment, readiness } from '../_shared/openai-runtime.ts';

export default {
  fetch: withSupabase<RelayDatabase>({ auth: ['secret'] }, async (request, context) => {
    const admin = context.supabaseAdmin;
    const env = await relayEnvironment(name => Deno.env.get(name), async () => {
      const { data, error } = await admin.rpc('assert_chat_provider_available', { p_provider: activeChatModel });
      return !error && data === true;
    });
    if (request.method === 'GET' && new URL(request.url).pathname.endsWith('/readiness')) {
      return readiness(env, fetch);
    }
    return handleOpenAIChat(request, { authorized: true, admin, env, fetcher: fetch });
  }),
};
