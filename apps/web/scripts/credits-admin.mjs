import { createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { isDeepStrictEqual, parseArgs, parseEnv } from "node:util";
import { z } from "zod";

// The SQL dry run echoes the proposal before it validates the write.
const operation = z
  .object({
    requestId: z.guid(),
    actor: z.string().trim().min(1),
    reason: z.string().trim().min(3),
  })
  .and(
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("audit"), userId: z.guid() }),
      z.object({
        action: z.literal("grant"),
        userId: z.guid(),
        amountMinor: z.int().positive().max(100_000_000),
      }),
      z.object({ action: z.literal("activate"), enabled: z.boolean() }),
      z.object({
        action: z.literal("price"),
        version: z.string().trim().min(1).max(100),
        prices: z
          .array(
            z.object({
              label: z.string().min(1).max(100),
              unitMinor: z.int().positive().max(1_000_000),
            }),
          )
          .min(1),
      }),
      z.object({
        action: z.literal("reconcile"),
        operationId: z.guid(),
        outcome: z.enum(["succeeded", "refunded"]),
        evidence: z.string().trim().min(10),
      }),
    ]),
  );

// A local operator guard. Only the database can authorize and deduplicate writes.
export async function runCreditOperation({
  input,
  key,
  url,
  rpc,
  apply = false,
  confirm,
}) {
  const checked = operation.safeParse(input);
  if (!checked.success) {
    const fields = checked.error.issues.map(
      (issue) => issue.path.join(".") || "operation",
    );
    throw new Error("Invalid credit operation fields: " + fields.join(", "));
  }
  if (Object.hasOwn(input, "apply") || Object.hasOwn(input, "confirm"))
    throw new Error("Set --apply and --confirm on the CLI only.");
  const audit = input.action === "audit";
  if (audit && apply) throw new Error("Audit is read-only.");
  if (!apply && confirm !== undefined)
    throw new Error("Use --confirm only with --apply.");
  const endpoint = new URL(url);
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error("Use the plain Supabase project URL.");
  const target = endpoint.href.replace(/\/$/, "");
  const signature = () =>
    createHmac("sha256", key)
      .update(JSON.stringify(["zimage-credit-preview-v1", target, input]))
      .digest("hex");

  if (
    apply &&
    (!/^[a-f0-9]{64}$/.test(confirm ?? "") ||
      !timingSafeEqual(Buffer.from(confirm), Buffer.from(signature())))
  ) {
    throw new Error(
      "Preview first, then use --apply --confirm <confirm> with the same operation and project.",
    );
  }

  // Keep all original RPC fields, including model metadata and recovered text.
  const proposed = { ...input, apply };
  const { data, error } = await rpc("credit_admin", { p_input: proposed });
  if (error) throw new Error(`Credit operation rejected: ${error.message}`);
  const result = {
    mode: apply ? "apply" : "preview",
    target,
    requestId: input.requestId,
    result: data,
  };
  if (!apply && !audit) {
    if (data?.dryRun !== true || !isDeepStrictEqual(data.proposed, proposed))
      throw new Error("Preview did not match the requested operation.");
    result.confirm = signature();
  }
  return result;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      env: { type: "string" },
      apply: { type: "boolean", default: false },
      confirm: { type: "string" },
    },
  });
  if (!values.file)
    throw new Error(
      "Usage: node scripts/credits-admin.mjs --file operation.json [--env .env.local] [--apply --confirm <confirm>]",
    );
  const input = JSON.parse(fs.readFileSync(values.file, "utf8"));
  const env = {
    ...(values.env ? parseEnv(fs.readFileSync(values.env, "utf8")) : {}),
    ...process.env,
  };
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL;
  const key =
    env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key)
    throw new Error(
      "Missing Supabase URL/server-only credentials (SUPABASE_SECRET_KEY).",
    );
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const outcome = await runCreditOperation({
    input,
    url,
    key,
    rpc: client.rpc.bind(client),
    apply: values.apply,
    confirm: values.confirm,
  });
  console.log(JSON.stringify(outcome, null, 2));
}
