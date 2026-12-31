import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";

export type Scope =
  { service: true } | { service: false; token: () => string | undefined };
export type NativeRow = Record<string, unknown>;
export const service = { service: true } as const;
export const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const runtime = globalThis as typeof globalThis & { zimageNativePool?: Pool };
export function database() {
  if (process.env.ZIMAGE_BACKEND !== "native")
    throw new Error("Native backend not enabled");
  if (runtime.zimageNativePool) return runtime.zimageNativePool;
  const value = process.env.ZIMAGE_DATABASE_URL;
  if (!value) throw new Error("Native database not configured");
  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.username !== "zimage_app" ||
    !/^\/zimage_native(?:_test|_qa|_stage)?$/.test(url.pathname) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    [...url.searchParams.keys()].some((key) => key !== "host") ||
    url.searchParams.getAll("host").length > 1 ||
    (url.searchParams.has("host") &&
      !url.searchParams.get("host")?.startsWith("/"))
  ) {
    throw new Error("Dedicated local runtime connection required");
  }
  const pool = new Pool({
    connectionString: value,
    application_name: "zimage-native",
    options: "-c timezone=UTC",
    max: 4,
    connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 15000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 10000,
  });
  pool.on("error", () =>
    console.warn("[native] idle database connection closed"),
  );
  runtime.zimageNativePool = pool;
  return pool;
}

export async function liveIdentity(
  db: PoolClient,
  token?: string,
  recovery = false,
) {
  if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return;
  const { rows } = await db.query<{
    id: string;
    email: string;
    session_id: string;
    purpose: string;
  }>(
    `select u.id, u.email, s.id as session_id, s.purpose
      from auth.sessions s join auth.users u on u.id=s.user_id
      join public.account_profiles p on p.user_id=u.id and p.status='active'
      where s.token_hash=$1 and s.not_after>clock_timestamp() and (s.purpose='login' or $2)
      and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now())`,
    [tokenHash(token), recovery],
  );
  return rows[0];
}

// Never persist an identity in a pooled connection. A user call re-resolves the
// opaque token and uses RLS even if the previous request already checked it.
export async function transaction<T>(
  scope: Scope,
  run: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await database().connect();
  let destroy = false;
  try {
    await db.query(
      "begin; set local role service_role; set local search_path=pg_catalog,public; set local timezone='UTC'",
    );
    if (!scope.service) {
      const user = await liveIdentity(db, scope.token());
      if (!user)
        throw Object.assign(new Error("unauthorized"), { code: "P0001" });
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({
          sub: user.id,
          session_id: user.session_id,
          role: "authenticated",
          is_anonymous: false,
        }),
      ]);
    }
    const result = await run(db);
    await db.query("commit");
    return result;
  } catch (error) {
    try {
      await db.query("rollback");
    } catch {
      destroy = true;
    }
    throw error;
  } finally {
    db.release(destroy);
  }
}

// Only machine-readable reasons explicitly raised by the business functions
// cross the adapter. Driver diagnostics can contain SQL, names and user data.
const statusByCode = new Map<string, number>([
  ["22023", 400],
  ["23514", 400],
  ["P0001", 400],
  ["42501", 403],
  ["23503", 409],
  ["23505", 409],
  ["40001", 409],
  ["PGRST116", 406],
]);

export function failure(reason: unknown) {
  const error = reason as { code?: string; message?: string };
  const code = error?.code ?? "native_unavailable";
  const message =
    statusByCode.has(code) &&
    /^(?:[a-z][a-z0-9_]{1,95}|(?:feature_disabled|preview_quota_exceeded):[a-z_]{1,48})$/.test(
      error.message ?? "",
    )
      ? error.message!
      : code;
  const status =
    message === "unauthorized" ? 401 : (statusByCode.get(code) ?? 503);
  if (status === 503)
    console.warn(
      "[native] database operation unavailable",
      /^[0-9A-Z]{5}$/.test(code) ? code : "unavailable",
    );
  return { data: null, error: { code, message, status }, count: null, status };
}

export function identifier(key: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(key))
    throw new Error("Invalid SQL identifier");
  return `"${key}"`;
}

// RPC access is restricted twice. The caller has a fixed operation list and
// PostgreSQL checks the grants for the currently active role.
const userCalls = new Set([
  "require_verified_user_id",
  "list_sessions_with_activity",
  "request_account_deletion",
]);
const serviceCalls = new Set([
  "apparel_dispatch",
  "archive_image_message",
  "assert_chat_provider_available",
  "chat_usage_dispatch",
  "claim_image_generation",
  "cleanup_worker_step",
  "claim_cleanup_work",
  "commerce_dispatch",
  "commerce_package_dispatch",
  "commit_preview_usage",
  "complete_chat_turn",
  "consume_auth_rate_limit",
  "credit_dispatch",
  "generation_worker_step",
  "get_commerce_capabilities",
  "get_creative_batch_progress",
  "get_provider_health",
  "get_user_quota",
  "openai_chat_relay",
  "openai_text_relay",
  "promote_commerce_reference",
  "provider_diagnostic",
  "prune_preview_usage",
  "reconcile_reference_promotion_usage",
  "record_chat_provider_result",
  "record_image_safety_decision",
  "recreate_image_generation",
  "reference_write_intent",
  "release_preview_usage",
  "request_session_deletion",
  "reserve_preview_usage",
  "retry_image_generation",
  "start_chat_turn",
  "submit_image_generation",
]);
const jsonKeys = new Set([
  "p_input",
  "p_payload",
  "p_compiled",
  "p_config",
  "p_result",
  "p_metadata",
]);

export async function rpc(
  scope: Scope,
  operation: string,
  input: NativeRow = {},
) {
  try {
    if (!(scope.service ? serviceCalls : userCalls).has(operation))
      throw Object.assign(new Error("Unsupported RPC"), { code: "42501" });
    const values: unknown[] = [];
    const parameters = Object.entries(input)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => {
        values.push(
          value != null && jsonKeys.has(name) ? JSON.stringify(value) : value,
        );
        return `${identifier(name)} => $${values.length}`;
      });
    const call = `public.${identifier(operation)}(${parameters.join(",")})`;
    const list = operation === "list_sessions_with_activity";
    const sql = list
      ? `select to_jsonb(r) as data from ${call} r`
      : `select to_jsonb(${call}) as data`;
    const data = await transaction(scope, async (db) => {
      const { rows } = await db.query<{ data: unknown }>(sql, values);
      return list ? rows.map((r) => r.data) : (rows[0]?.data ?? null);
    });
    return { data, error: null, status: 200 };
  } catch (error) {
    return failure(error);
  }
}
