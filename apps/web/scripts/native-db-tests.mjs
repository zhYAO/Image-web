// Exercise the shared SQL contracts on a disposable native test cluster only.
// The hosted scheduler and extensions deliberately have no production doubles.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const dir = fileURLToPath(
  new URL("../../../supabase/tests/database/", import.meta.url),
);
const env = process.env;
assert.equal(env.ZIMAGE_NATIVE_TESTS, "1");
assert.equal(env.ZIMAGE_BACKEND, "native");
assert.equal(env.PGDATABASE, "zimage_native_test");
assert.ok(env.PGHOST?.startsWith("/") && !env.PGSERVICE && !env.PGHOSTADDR);
const db = new pg.Client({ connectionTimeoutMillis: 4000 });
await db.connect();

const replace = (text, from, to) => {
  const parts = text.split(from);
  assert.equal(
    parts.length,
    2,
    "Review native test adaptation after shared test change",
  );
  return parts.join(to);
};
function statements(name, text) {
  if (name === "phase1_generation_queue.test.sql") {
    text = replace(
      text,
      "select has_extension('pgmq', 'pgmq extension is installed');",
      "select ok(to_regprocedure('pgmq.read(text,integer,integer)') is not null, 'local visibility queue installed');",
    );
    text = replace(
      text,
      "exists (select 1 from pgmq.meta where queue_name = 'image_generation')",
      "to_regclass('pgmq.q_image_generation') is not null",
    );
  }
  if (name === "creative_batch_worker.test.sql") {
    text = replace(
      text,
      "select is(private.wake_creative_batch_worker(), null::bigint,\n  'idle cron does not enqueue an HTTP request');",
      "select ok(to_regprocedure('private.wake_creative_batch_worker()') is null, 'no HTTP wakeup in native mode');",
    );
  }
  return text;
}

let count = 0,
  passed = 0,
  failures = 0;
async function run(name, sql) {
  try {
    const results = await db.query(sql);
    const lines = [results]
      .flat()
      .flatMap((s) => s.rows)
      .flatMap(Object.values)
      .filter((s) => typeof s === "string")
      .flatMap((s) => s.split("\n"));
    const plan = lines.filter((s) => /^1\.\.\d+$/.test(s));
    const tests = lines.filter((s) => /^(not )?ok \d+/.test(s));
    assert.equal(plan.length, 1);
    assert.ok(tests.length && tests.length === Number(plan[0].slice(3)));
    for (const [i, line] of tests.entries()) {
      if (
        line.split(" ", 2).join(" ") !== "ok " + (i + 1) ||
        /#\s*(skip|todo)\b/i.test(line)
      ) {
        console.error(name, "failed or skipped assertion", i + 1);
        failures++;
      } else passed++;
    }
    count++;
  } catch (error) {
    console.error(
      name,
      "suite incomplete",
      error.code ?? "invalid_result",
      error.position ?? "-",
    );
    failures++;
  } finally {
    await db.query("rollback");
  }
}

let adjusted = false;
try {
  const {
    rows: [target],
  } = await db.query(`select current_database() as db,
    current_setting('TimeZone') as zone, inet_server_addr() is null as local,
    (select count(*)::int from auth.users) as accounts,
    (select count(*)::int from storage.objects) as objects,
    (select count(*)::int from pgmq.q_image_generation) as enqueued`);
  assert.deepEqual(target, {
    db: "zimage_native_test",
    zone: "UTC",
    local: true,
    accounts: 0,
    objects: 0,
    enqueued: 0,
  });
  // Legacy fixtures populate sessions and object keys without credentials or
  // file metadata. Test-only unguessable defaults never reach a release.
  await db.query(`set search_path=public,extensions;
    set statement_timeout='100s';set lock_timeout='12s';
    create extension if not exists pgtap with schema extensions;
    create extension if not exists dblink with schema extensions;
    alter table auth.sessions alter column token_hash set default gen_random_uuid()::text,
      alter column not_after set default now()+interval '1 day';
    alter table storage.objects alter column metadata set default '{}'`);
  adjusted = true;
  const exempt = new Set([
    "phase1_scheduling.test.sql",
    "optimization_admission.test.sql",
    "phase2_legacy_upgrade.test.sql",
  ]);
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith(".test.sql") || exempt.has(file)) continue;
    await run(file, statements(file, await readFile(dir + file, "utf8")));
  }
  await run(
    "native scheduler and readiness",
    `begin;
    select plan(14);
    select ok(not exists(select from pg_extension where extname in ('pgmq','pg_cron','pg_net','supabase_vault')), 'no hosted extensions');
    select ok(to_regprocedure('public.schedule_cleanup_worker()') is null, 'no hosted cleanup schedule');
    select ok(to_regprocedure('public.schedule_generation_worker()') is null, 'no hosted generation schedule');
    select ok(not has_function_privilege('authenticated','public.claim_image_generation()','execute'),'no user claims');
    select ok(has_function_privilege('service_role','public.claim_image_generation()','execute'),'worker claims');
    select ok(not has_schema_privilege('anon','pgmq','usage'), 'no guest queue access');
    select ok(not has_schema_privilege('authenticated','pgmq','usage'), 'no direct user wakeups');
    select ok(not has_function_privilege('authenticated','public.claim_cleanup_work()','execute'),'no user cleanup');
    select ok(has_function_privilege('service_role','public.claim_cleanup_work()','execute'),'worker cleanup');
    select ok(not exists (select from pg_roles where rolname='zimage_app' and (rolbypassrls or rolsuper or rolinherit)), 'no elevated login');
    select ok(not exists (select from pg_class where relnamespace in ('auth'::regnamespace,'storage'::regnamespace) and relkind='r' and not relrowsecurity), 'private tables have RLS');
    select ok(to_regprocedure('private.wake_generation_worker()') is null, 'no hosted wake');
    select ok(not has_schema_privilege('authenticated','storage','usage'), 'no user access to storage');
    select ok(not has_schema_privilege('anon','storage','usage'), 'no guest access to storage');
    select * from finish();rollback;`,
  );
  console.log({ count, passed, failures, excluded: [...exempt] });
  if (failures) process.exitCode = 1;
} finally {
  try {
    if (adjusted)
      await db.query(`alter table auth.sessions alter column token_hash drop default,
        alter column not_after drop default;
        alter table storage.objects alter column metadata drop default`);
  } finally {
    await db.end();
  }
}
