import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../lib/supabase/database.generated";
import { nativeAuth, deleteInactiveUser } from "./auth";
import { rpc, service, type Scope, type NativeRow } from "./database";
import { NativeQuery } from "./queries";
import { nativeBucket } from "./storage";

function access(scope: Scope) {
  return {
    rpc: (name: string, args?: NativeRow) => rpc(scope, name, args),
    from: (table: string) => new NativeQuery(scope, table),
  };
}

// Keep the existing domain stores and their generated column types. Only the
// server factories cross this boundary. There is no native SDK or public SQL API.
export function nativeAdmin() {
  return {
    ...access(service),
    storage: { from: nativeBucket },
    auth: { admin: { deleteUser: deleteInactiveUser } },
  } as unknown as SupabaseClient<Database>;
}
export function nativeUser(cookie: Parameters<typeof nativeAuth>[0]) {
  return {
    ...access({ service: false, token: cookie.read }),
    auth: nativeAuth(cookie),
  } as unknown as SupabaseClient<Database>;
}
