import { handleOpenAIChat } from "../../../../supabase/functions/_shared/openai-chat-relay.ts";
import { handleOpenAiText } from "../../../../supabase/functions/_shared/openai-text-relay.ts";
import {
  activeChatModel,
  relayEnvironment,
} from "../../../../supabase/functions/_shared/openai-runtime.ts";
import { rpc, service } from "./database";

export function providerEnabled() {
  const key = process.env.OPENAI_API_KEY?.trim();
  return (
    process.env.ZIMAGE_OPENAI_ENABLED === "true" &&
    !!key &&
    !/^replace_/i.test(key)
  );
}

// An in-process call, never a publicly addressable relay. Billing and receipt
// recovery still use the same fenced database functions as the original jobs.
export function nativeRelay(
  kind: "text" | "chat",
  upstream: typeof fetch = fetch,
): typeof fetch {
  return async (_input, init) => {
    if (process.env.ZIMAGE_BACKEND !== "native")
      throw new Error("Native backend disabled");
    const admin = {
      rpc: (name: string, args: Record<string, unknown>) =>
        rpc(service, name, args),
    };
    const env = await relayEnvironment(
      (name) => process.env[name],
      async () => {
        const { data, error } = await admin.rpc(
          "assert_chat_provider_available",
          { p_provider: activeChatModel },
        );
        return !error && data === true;
      },
    );
    const handler = kind === "chat" ? handleOpenAIChat : handleOpenAiText;
    return handler(new Request(`zimage://local/${kind}`, init), {
      authorized: true,
      admin,
      env,
      fetcher: upstream,
    });
  };
}
