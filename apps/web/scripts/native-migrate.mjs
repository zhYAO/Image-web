import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";

const root = fileURLToPath(new URL("../../../", import.meta.url));
// Hosted HTTP wakeups and cron credentials have no place on this host.
// Keep every non-scheduling business change, including legacy column defaults.
const schedulerOnly = new Set([
  "20260824092606_phase1_cleanup_schedule.sql",
  "20260824142104_phase1_generation_schedule.sql",
  "20260825034227_phase1_modern_secret_key_scheduling.sql",
  "20261010100200_retire_creative_batch_cron.sql",
]);

function between(source, start, end = "") {
  const from = source.indexOf(start);
  const to = end ? source.indexOf(end, from + 1) : source.length;
  if (from < 0 || to <= from || source.lastIndexOf(start) !== from) {
    throw new Error("Unexpected upstream SQL boundary");
  }
  return source.slice(0, from) + source.slice(to);
}

export function nativeSql(name, source) {
  if (schedulerOnly.has(name)) return "";
  let sql = source;
  if (name.startsWith("20260824061043_")) {
    // gen_random_uuid() ships with core PostgreSQL.
    sql = sql.replace(
      "create extension if not exists pgcrypto with schema extensions;",
      "",
    );
  }
  if (name.startsWith("20260824063746_")) {
    sql = sql
      .replace("create extension if not exists pgmq;", "")
      .replace("select pgmq.create('image_generation');", "");
  }
  if (name.startsWith("20261008163150_")) {
    sql = between(sql, "create function private.wake_creative_batch_worker()");
  }
  if (name.startsWith("20261209090000_")) {
    sql = between(
      sql,
      "-- The durable queue remains authoritative.",
      "-- Cap simultaneous live claims",
    );
  }
  if (name.startsWith("20261210120000_")) {
    sql = between(
      sql,
      "create or replace function private.schedule_generation_worker()",
      "create or replace function private.submit_image_generation(",
    );
  }
  if (/\b(?:cron|vault|net)\s*\.|create extension|pgmq\.create\(/i.test(sql)) {
    throw new Error(`Review external dependencies in ${name}`);
  }
  return sql;
}

export async function plan(directory = root) {
  const folder = resolve(directory, "supabase/migrations");
  const files = (await readdir(folder))
    .filter((n) => /^\d{14}_\w+\.sql$/.test(n))
    .sort();
  if (!files.includes("20261229132600_commerce_retouch.sql"))
    throw new Error("Incomplete business migrations");
  const steps = [
    [
      "bootstrap.sql",
      await readFile(
        resolve(directory, "ops/aliyun/native/bootstrap.sql"),
        "utf8",
      ),
    ],
  ];
  for (const file of files) {
    steps.push([
      file,
      nativeSql(file, await readFile(resolve(folder, file), "utf8")),
    ]);
  }
  const directoryNative = resolve(directory, "ops/aliyun/native/migrations");
  for (const file of (await readdir(directoryNative))
    .filter((n) => /^\d+_\w+\.sql$/.test(n))
    .sort()) {
    steps.push([file, await readFile(resolve(directoryNative, file), "utf8")]);
  }
  return steps.map(([name, sql]) => ({
    name,
    sql,
    hash: createHash("sha256").update(sql).digest("hex"),
  }));
}

export async function migrate(client, steps) {
  let step = "target";
  await client.query("begin");
  try {
    const {
      rows: [target],
    } = await client.query(
      `select current_database() as db, current_setting('server_version_num')::int as version`,
    );
    if (
      !/^zimage_native(?:_test|_qa|_stage)?$/.test(target.db) ||
      target.version < 170000
    )
      throw new Error("Invalid dedicated target");
    await client.query(
      `set local lock_timeout = '5s'; set local search_path = public,extensions; set local timezone = 'UTC'`,
    );
    await client.query(
      "select pg_advisory_xact_lock(hashtextextended('zimage-native-migration',0))",
    );
    const {
      rows: [state],
    } = await client.query(`select to_regclass('zimage_ops.steps') as steps,
      exists(select from pg_namespace where nspname in ('private','auth','storage','pgmq','zimage_ops')) or
      exists(select from pg_tables where schemaname = 'public') as occupied`);
    if (!state.steps) {
      if (state.occupied)
        throw new Error("Refusing to adopt an existing database");
      await client.query(`create schema zimage_ops; create table zimage_ops.steps (
        name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
    }
    const history = await client.query(
      "select name,checksum from zimage_ops.steps",
    );
    const done = new Map(history.rows.map((row) => [row.name, row.checksum]));
    for (const { name, sql, hash } of steps) {
      step = name;
      if (done.has(name)) {
        if (done.get(name) !== hash)
          throw new Error("Migration checksum changed");
        done.delete(name);
        continue;
      }
      if (sql) await client.query(sql);
      await client.query(
        "insert into zimage_ops.steps(name,checksum) values($1,$2)",
        [name, hash],
      );
    }
    if (done.size) throw new Error("Database is newer than this build");
    const initialPassword = process.env.ZIMAGE_INITIAL_PASSWORD;
    if (initialPassword) {
      if (!/^[a-zA-Z0-9_-]{48,96}$/.test(initialPassword))
        throw new Error("Invalid bootstrap secret");
      await client.query(
        "select set_config('zimage_ops.initial_password',$1,true)",
        [initialPassword],
      );
      await client.query(`do $install$ begin
        if exists(select from pg_authid where rolname='zimage_app' and rolpassword is null) then
          set local password_encryption='scram-sha-256';
          execute format('alter role zimage_app password %L', current_setting('zimage_ops.initial_password'));
        end if;
      end $install$`);
    }
    await client.query("commit");
    return steps.length - history.rowCount;
  } catch (error) {
    await client.query("rollback");
    // Do not include the connection string, SQL, or any bound values in logs.
    throw new Error(
      `Native installation failed at ${step} [${error.code ?? error.message}] position ${error.position ?? "-"}`,
      { cause: error },
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (
    process.env.ZIMAGE_BACKEND !== "native" ||
    (!["127.0.0.1", "::1"].includes(process.env.PGHOST) &&
      !process.env.PGHOST?.startsWith("/"))
  )
    throw new Error("Dedicated local PostgreSQL required");
  const client = new pg.Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const applied = await migrate(client, await plan());
    console.log(`Native schema verified, ${applied} new steps`);
  } catch (error) {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
