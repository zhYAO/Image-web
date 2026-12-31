// From the repository root, against the isolated QA SSH tunnel only.
// No tokens, real mailboxes, input images or generation requests are used.
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const port = process.argv[2];
assert.equal(process.env.ZIMAGE_NATIVE_TESTS, "1");
assert.equal(port, "17982", "Use the QA loopback tunnel");
const base = "http://127.0.0.1:" + port;
const src = "apps/web/app/api";
const list = [];
for (const name of (await readdir(src, { recursive: true }))
  .filter((x) => x.endsWith("/route.ts"))
  .sort()) {
  const t = await readFile(src + "/" + name, "utf8");
  for (const [, method] of t.matchAll(
    /export (?:async function |const |function )(GET|POST|PATCH|DELETE|OPTIONS|PUT)\b/g,
  )) {
    const key = "/api/" + name.slice(0, -9).replace(/\[(\w+)\]/g, "{$1}");
    assert.ok(/^\/api\/[\w./{}-]+$/.test(key) && !key.includes(".."));
    list.push({ method, key });
  }
}
assert.equal(list.length, 66);
const noop = new Set([
  "/api/openapi.json",
  "/api/meta",
  "/api/health/ready",
  "/api/public-config",
  "/api/auth/logout",
  "/api/skills",
  "/api/creative-templates",
]);
const gone = new Set([
  "/api/creative-batches",
  "/api/creative-batches/{id}",
  "/api/internal/creative-batch-worker",
]);
function expected(key, method) {
  if (noop.has(key)) return 200;
  if (method === "POST" && gone.has(key)) return 410;
  if (key === "/api/assets/{id}/content") return 404;
  if (
    (key.startsWith("/api/auth/") || key === "/api/account") &&
    method !== "GET"
  )
    return 400;
  return 401;
}
const contract = await (
  await fetch(base + "/api/openapi.json", { redirect: "error" })
).json();
let unexpected = 0;
const rows = [];
for (const { method, key } of list) {
  const params = key.replace(/\{\w+\}/g, () => randomUUID());
  const body = method === "GET" ? undefined : "{}";
  const r = await fetch(base + params, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(9000),
    headers: {
      origin: base,
      "content-type": "application/json",
      "x-real-ip": "192.0.2.8",
    },
    body,
  });
  const data = await r.json().catch(() => ({}));
  const api = contract.paths[key]?.[method.toLowerCase()];
  const code =
    typeof data?.code === "string" && /^[a-z_]+$/.test(data.code)
      ? data.code
      : "-";
  const ok =
    !!api &&
    expected(key, method) === r.status &&
    (!r.ok ||
      !/postgresql:\/\/|BEGIN PRIVATE KEY|SUPABASE_SECRET_KEY|OPENAI_API_KEY/.test(
        JSON.stringify(data),
      ));
  if (!ok) unexpected++;
  rows.push([method, key, r.status, code, ok]);
  console.log(ok ? "ok" : "CHECK", method, key, r.status, code);
}
console.log({ total: rows.length, unexpected });
if (unexpected) process.exitCode = 1;
