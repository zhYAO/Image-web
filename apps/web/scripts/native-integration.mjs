// Bundle only in the disposable QA installation. No calls to a real mailbox.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { nativeAuth } from "../server/native/auth.ts";
import {
  database,
  service,
  transaction,
  rpc,
} from "../server/native/database.ts";
import { nativeAdmin, nativeUser } from "../server/native/client.ts";
import { nativeBucket, serveAsset } from "../server/native/storage.ts";
import { nativeOrigin } from "../server/native/settings.ts";

function browser() {
  let value;
  const cookie = {
    read: () => value,
    write: (next) => {
      value = next;
    },
  };
  const letters = [];
  const auth = nativeAuth(cookie, async (email, code, kind) => {
    letters.push({ email, code, kind });
  });
  const client = nativeUser(cookie);
  return { auth, client, cookie, letters };
}

async function register() {
  const tab = browser();
  const email = `qa-${randomUUID()}@example.invalid`;
  const password = randomBytes(20).toString("hex");
  const options = { data: { accepted_legal_version: "qa-only" } };
  assert.ok(!(await tab.auth.signUp({ email, password, options })).error);
  assert.ok((await tab.auth.signInWithPassword({ email, password })).error);
  const otp = tab.letters.shift().code;
  assert.ok(
    (
      await tab.auth.verifyOtp({
        email,
        token: otp === "000000" ? "000001" : "000000",
        type: "signup",
      })
    ).error,
  );
  const answers = await Promise.all(
    [1, 2].map(() => tab.auth.verifyOtp({ email, token: otp, type: "signup" })),
  );
  assert.equal(answers.filter((a) => !a.error).length, 1);
  const id = answers.find((a) => !a.error).data.user.id;
  assert.equal((await tab.client.rpc("require_verified_user_id")).data, id);
  return { ...tab, id, email, password };
}

async function test() {
  const url = new URL(process.env.ZIMAGE_DATABASE_URL);
  assert.ok(/^\/zimage_native_(test|qa)$/.test(url.pathname));
  assert.equal(nativeOrigin().protocol, "http:");
  assert.equal(process.env.ZIMAGE_NATIVE_TESTS, "1");
  assert.equal(process.env.ZIMAGE_TURNSTILE_SECRET, undefined);
  assert.equal(process.env.ZIMAGE_SMTP_URL, undefined);
  const {
    rows: [server],
  } = await transaction(service, (db) =>
    db.query(
      "select current_database() as name,current_user as role,current_setting('TimeZone') as zone",
    ),
  );
  assert.equal(server.name, url.pathname.slice(1));
  assert.equal(server.role, "service_role");
  assert.equal(server.zone, "UTC");
  const admin = nativeAdmin();
  const a = await register(),
    b = await register();
  console.log(
    "PASS registration, email confirmation, wrong OTP and racing OTP reuse",
  );
  const s = randomUUID();
  const title = "白底商品 ' ; -- SELECT";
  const first = await admin
    .from("sessions")
    .upsert(
      { id: s, title, user_id: a.id },
      { onConflict: "id", ignoreDuplicates: true },
    )
    .select("id,title")
    .maybeSingle();
  assert.equal(first.error, null);
  assert.equal(first.data.title, title);
  const replay = await admin
    .from("sessions")
    .upsert(
      { id: s, title: "other", user_id: b.id },
      { onConflict: "id", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  assert.equal(replay.data, null);
  assert.equal(replay.error, null);
  const historical = await admin
    .from("creative_batches")
    .select("*")
    .eq("user_id", a.id)
    .eq("session_id", s)
    .order("created_at", { ascending: false })
    .limit(30);
  assert.equal(historical.error, null);
  assert.deepEqual(historical.data, []);
  assert.equal(
    (
      await admin
        .from("creative_batches")
        .select("session_id")
        .eq("id", randomUUID())
        .eq("user_id", b.id)
        .maybeSingle()
    ).data,
    null,
  );
  const profiles = await a.client
    .from("account_profiles")
    .update({ display_name: "用户甲" })
    .eq("user_id", a.id)
    .select("display_name")
    .single();
  assert.equal(profiles.error, null);
  assert.equal(profiles.data.display_name, "用户甲");
  for (const [tab, owner] of [
    [a, true],
    [b, false],
  ]) {
    const result = await tab.client
      .from("sessions")
      .select("id,title")
      .eq("id", s)
      .maybeSingle();
    assert.equal(result.error, null);
    assert.equal(result.data?.title, owner ? title : undefined);
    const list = await tab.client.rpc("list_sessions_with_activity", {
      p_user_id: tab.id,
    });
    assert.equal(list.error, null);
    assert.equal(
      list.data.some((r) => r.id === s),
      owner,
    );
    assert.ok((await tab.client.rpc("credit_admin", { p_input: {} })).error);
  }
  await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const expected = i % 2 ? a : b;
      assert.equal(
        (await expected.client.rpc("require_verified_user_id")).data,
        expected.id,
      );
    }),
  );
  console.log(
    "PASS transaction-scoped roles, user isolation, profile update, replay and parameter binding",
  );
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const ref = randomUUID(),
    path = `${a.id}/${s}/references/${ref}/reference.png`;
  const bucket = nativeBucket("uploads");
  const meta = await admin
    .from("reference_uploads")
    .insert({
      id: ref,
      user_id: a.id,
      session_id: s,
      storage_path: path,
      status: "expired",
      mime_type: "image/png",
      original_filename: "a.png",
      size_bytes: bytes.length,
      height: 1,
      width: 1,
    })
    .select("id")
    .single();
  assert.equal(meta.error, null);
  const intent = (action) =>
    admin.rpc("reference_write_intent", {
      p_user_id: a.id,
      p_reference_id: ref,
      p_operation: action,
    });
  assert.equal((await intent("register")).data, true);
  const options = { contentType: "image/png", upsert: false };
  assert.ok((await bucket.upload("../../x", bytes, options)).error);
  assert.ok(
    (await bucket.upload(path, bytes, { contentType: "text/html" })).error,
  );
  assert.equal((await bucket.upload(path, bytes, options)).error, null);
  assert.ok((await bucket.upload(path, bytes, options)).error);
  assert.equal(
    (await bucket.upload(path, bytes, { ...options, upsert: true })).error,
    null,
  );
  assert.ok(
    (
      await bucket.upload(path, Buffer.from("different"), {
        ...options,
        upsert: true,
      })
    ).error,
  );
  assert.ok((await bucket.createSignedUrl(path, 60)).error);
  const finalized = await intent("finalize");
  assert.equal(finalized.error, null);
  assert.equal(finalized.data.id, ref);
  assert.equal(
    (
      await b.client
        .from("reference_uploads")
        .select("id")
        .eq("id", ref)
        .maybeSingle()
    ).data,
    null,
  );
  const download = bucket.download(
    path,
    {},
    { signal: AbortSignal.timeout(20000) },
  );
  const cold = await download.catch(() => null);
  assert.ok(cold?.data);
  assert.deepEqual(Buffer.from(await cold.data.arrayBuffer()), bytes);
  assert.equal((await download).data, cold.data);
  const streamed = await bucket.download(path).asStream();
  assert.deepEqual(
    Buffer.from(await new Response(streamed.data).arrayBuffer()),
    bytes,
  );
  const signed = await bucket.createSignedUrl(path, 60);
  assert.equal(signed.error, null);
  const link = new URL(signed.data.signedUrl),
    object = link.pathname.split("/")[3];
  const get = (url) => serveAsset(object, new Request(url));
  const image = await get(link);
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);
  assert.equal((await get(link + "&expires=1")).status, 404);
  assert.equal(
    (
      await get(
        link.href.replace(/signature=.*/, "signature=" + "x".repeat(43)),
      )
    ).status,
    404,
  );
  await transaction(service, (db) =>
    db.query(
      "update public.reference_uploads set upload_expires_at=now()-interval '1 second' where id=$1",
      [ref],
    ),
  );
  assert.equal((await get(link)).status, 404);
  assert.equal((await bucket.remove([path])).error, null);
  assert.equal((await bucket.remove([path])).error, null);
  assert.ok((await bucket.download(path)).error);
  console.log(
    "PASS write intent, immutable file, signed GET, tamper, expiration, cross-account read and cleanup",
  );
  const other = browser();
  assert.ok(
    !(
      await other.auth.signInWithPassword({
        email: a.email,
        password: a.password,
      })
    ).error,
  );
  assert.ok(!(await a.auth.resetPasswordForEmail(a.email, {})).error);
  const token = a.letters.shift().code;
  const recovery = browser();
  assert.ok(
    !(
      await recovery.auth.verifyOtp({ email: a.email, type: "recovery", token })
    ).error,
  );
  assert.ok((await recovery.client.rpc("require_verified_user_id")).error);
  const replacement = randomBytes(24).toString("hex");
  assert.equal(
    (await recovery.auth.updateUser({ password: replacement })).error,
    null,
  );
  assert.ok((await a.client.rpc("require_verified_user_id")).error);
  assert.ok((await other.client.rpc("require_verified_user_id")).error);
  assert.ok(
    (await a.auth.signInWithPassword({ email: a.email, password: a.password }))
      .error,
  );
  assert.ok(
    !(
      await a.auth.signInWithPassword({ email: a.email, password: replacement })
    ).error,
  );
  assert.ok(
    (await a.auth.verifyOtp({ email: a.email, type: "recovery", token })).error,
  );
  const saved = a.cookie.read();
  await a.auth.signOut({ scope: "local" });
  assert.ok(
    (
      await rpc(
        { service: false, token: () => saved },
        "require_verified_user_id",
      )
    ).error,
  );
  assert.ok((await admin.auth.admin.deleteUser(b.id)).error);
  assert.equal((await b.client.rpc("request_account_deletion")).error, null);
  assert.ok((await b.client.rpc("require_verified_user_id")).error);
  console.log(
    "PASS password recovery, revoke all sessions, logout replay and deletion admission",
  );
}
try {
  await test();
} catch (error) {
  console.error(
    error.code ?? "test_failed",
    error.stack
      ?.split("\n")
      .filter((l) => l.includes(" at "))
      .slice(0, 3),
  );
  if (error.code === "ERR_ASSERTION")
    console.error(
      "assertion",
      error.actual?.code ?? typeof error.actual,
      error.expected?.code ?? typeof error.expected,
    );
  process.exitCode = 1;
} finally {
  if (globalThis.zimageNativePool) await database().end();
}
