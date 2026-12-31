import { afterEach, describe, expect, it, vi } from "vitest";
import { failure, identifier, rpc, service } from "@/server/native/database";
import { NativeQuery } from "@/server/native/queries";
import { nativeOrigin } from "@/server/native/settings";
import { readRuntimePublicConfig } from "@/server/runtime/public-config";
import { nativeBucket, serveAsset } from "@/server/native/storage";
import { encodePassword, passwordMatches } from "@/server/native/password";
import { nativeRelay } from "@/server/native/relay";

afterEach(() => vi.unstubAllEnvs());
describe("native PostgreSQL backend boundary", () => {
  it.each([
    ["42501", "task_not_found", 403],
    ["22023", "invalid_references", 400],
    ["40001", "commerce_slot_active", 409],
    ["23505", "idempotency_conflict", 409],
    ["23503", "session_not_found", 409],
    ["23514", "invalid_request", 400],
    ["P0001", "unauthorized", 401],
    ["P0001", "insufficient_credits", 400],
    ["P0001", "preview_quota_exceeded:upload_user_day", 400],
    ["P0001", "feature_disabled:generation", 400],
  ])("keeps the domain reason for %s/%s", (code, message, status) => {
    expect(failure({ code, message })).toMatchObject({
      error: { code, message },
      status,
    });
  });
  it("never exposes native statements, connection strings or internal details", () => {
    const details = {
      message: "duplicate key value violates unique constraint secret",
      detail: "a customer email",
      query: "secret SQL",
      code: "23505",
    };
    expect(failure(details).error.message).toBe("23505");
    expect(
      failure({ code: "42501", message: "permission denied for table users" })
        .error.message,
    ).toBe("42501");
    expect(JSON.stringify(failure(details))).not.toContain("secret");
  });
  it("rejects dynamic SQL fragments and privileged calls before opening a database connection", async () => {
    expect(() => identifier("owners;select")).toThrow();
    expect(() => new NativeQuery(service, "auth.users")).toThrow();
    expect(() =>
      new NativeQuery(service, "sessions").or("status=active"),
    ).toThrow();
    expect(() =>
      new NativeQuery(service, "generations").order("x;delete"),
    ).toThrow();
    expect(
      (await rpc({ service: false, token: () => undefined }, "credit_admin"))
        .status,
    ).toBe(403);
    expect((await rpc(service, "set_runtime_flag")).status).toBe(403);
  });
  it("publishes only client settings and requires real registration dependencies", () => {
    const env = {
      ZIMAGE_BACKEND: "native",
      ZIMAGE_DATABASE_URL: "postgresql://zimage_app@127.0.0.1/zimage_native",
      ZIMAGE_STORAGE_ROOT: "/private/media",
      ZIMAGE_PUBLIC_ORIGIN: "https://image.example.org",
      ZIMAGE_AUTH_KEY: "x".repeat(40),
      ZIMAGE_SIGNING_KEY: "y".repeat(40),
      AUTH_RATE_LIMIT_PEPPER: "z".repeat(32),
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "public-only",
      APPROVED_LEGAL_VERSION: "contract",
    };
    expect(
      readRuntimePublicConfig({ ...env, ZIMAGE_DATABASE_URL: "" }),
    ).toBeNull();
    const data = readRuntimePublicConfig(env);
    expect(data?.registrationEnabled).toBe(false);
    expect(data).toMatchObject({ dataMode: "http", formalAuth: true });
    expect(JSON.stringify(data)).not.toMatch(/postgresql|xxxx|yyyy|media/);
    expect(
      readRuntimePublicConfig({
        ...env,
        ZIMAGE_TURNSTILE_SECRET: "secret",
        ZIMAGE_SMTP_URL: "smtps://mail:secret@example.org",
        ZIMAGE_SMTP_FROM: "a@example.org",
      })?.registrationEnabled,
    ).toBe(true);
  });
  it("limits development origins and rejects invalid or stale asset grants", async () => {
    expect(() => nativeOrigin("http://public.example")).toThrow();
    expect(() => nativeOrigin("https://user@example.org")).toThrow();
    expect(() => nativeOrigin("https://example.org/path")).toThrow();
    vi.stubEnv("ZIMAGE_BACKEND", "native");
    const id = crypto.randomUUID();
    for (const q of [
      "",
      "?expires=1000000000&signature=" + "x".repeat(43),
      "?expires=9999999999&signature=" + "x".repeat(43),
    ]) {
      expect(
        (await serveAsset(id, new Request("https://example.org/" + q))).status,
      ).toBe(404);
    }
    expect(
      (
        await nativeBucket("uploads").upload(
          "../../escape",
          new Uint8Array(1),
          { contentType: "image/png" },
        )
      ).error,
    ).not.toBeNull();
    expect(
      (await nativeBucket("generated").createSignedUrl("key", 3600)).error,
    ).not.toBeNull();
  });
  it("supports cold reads through both the blob and abortable streaming contracts", async () => {
    const controller = new AbortController();
    controller.abort();
    const read = nativeBucket("uploads").download(
      "invalid",
      {},
      { signal: controller.signal },
    );
    const first = await read.catch(() => null);
    expect(first?.error).toBeTruthy();
    expect(await read).toBe(first);
    expect((await read.asStream()).error).toBeTruthy();
  });
  it("hashes secrets with independent salts and never accepts malformed hashes", async () => {
    const password = crypto.randomUUID();
    const hash = await encodePassword(password);
    expect(hash).not.toBe(await encodePassword(password));
    expect(await passwordMatches(password, hash)).toBe(true);
    expect(await passwordMatches(password + "x", hash)).toBe(false);
    expect(await passwordMatches(password, "scrypt1:bad")).toBe(false);
  });
  it("does not contact a model when AI has been disabled", async () => {
    vi.stubEnv("ZIMAGE_BACKEND", "native");
    vi.stubEnv("ZIMAGE_OPENAI_ENABLED", "false");
    const send = vi.fn();
    const response = await nativeRelay("chat", send)("zimage://local/chat", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });
});
