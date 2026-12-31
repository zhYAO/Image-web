import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { runCreditOperation } from "./credits-admin.mjs";
import {
  database,
  transaction,
  service,
  rpc,
} from "../server/native/database.ts";
import { nativeOrigin, nativeSecret } from "../server/native/settings.ts";
import { handleProviderDiagnostic } from "../../../supabase/functions/_shared/provider-diagnostics.ts";
import {
  readiness,
  relayEnvironment,
} from "../../../supabase/functions/_shared/openai-runtime.ts";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      apply: { type: "boolean" },
      confirm: { type: "string" },
    },
  });
  const command = positionals[0];
  if (process.env.ZIMAGE_BACKEND !== "native" || positionals.length !== 1)
    throw Error("Native command required");
  const env = (name) => process.env[name];
  if (command === "readiness") {
    const status = await readiness(
      await relayEnvironment(env, async () => false),
      fetch,
    );
    return status.json();
  }
  if (command === "check") {
    const result = await transaction(service, async (db) =>
      db.query(`select current_database() as database,
      (select count(*)::int from auth.users) as accounts,
      (select count(*)::int from public.generations) as generations,
      (select count(*)::int from storage.objects) as objects,
      (select count(*)::int from storage.pending_unlinks) as pending_unlinks`),
    );
    return result.rows[0];
  }
  if (!values.file) throw Error("Input file required");
  const input = JSON.parse(await readFile(values.file, "utf8"));
  if (command === "diagnostic") {
    if (input.action === "run" && !values.apply)
      throw Error("Billable diagnostic requires --apply");
    const result = await handleProviderDiagnostic(
      new Request("zimage://internal/diagnostic", {
        method: "POST",
        body: JSON.stringify(input),
      }),
      {
        authorized: true,
        admin: { rpc: (name, args) => rpc(service, name, args) },
        env,
        fetcher: fetch,
      },
    );
    return result.json();
  }
  if (command !== "credits") throw Error("Unknown command");
  // Bind the preview to this installation and this database, including QA.
  const dbName = new URL(process.env.ZIMAGE_DATABASE_URL).pathname;
  return runCreditOperation({
    input,
    url: nativeOrigin().origin + dbName,
    key: nativeSecret("ZIMAGE_AUTH_KEY"),
    apply: values.apply,
    confirm: values.confirm,
    rpc: async (name, args) => {
      if (name !== "credit_admin") throw Error("Unknown credit action");
      return transaction(service, async (db) => {
        const { rows } = await db.query(
          "select public.credit_admin($1::jsonb) as data",
          [args.p_input],
        );
        return { data: rows[0].data, error: null };
      });
    },
  });
}
try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(
    "Native operator command failed",
    error.code ?? "invalid_request",
  );
  process.exitCode = 1;
} finally {
  if (globalThis.zimageNativePool) await database().end();
}
