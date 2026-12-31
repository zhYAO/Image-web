export function nativeOrigin(value = process.env.ZIMAGE_PUBLIC_ORIGIN) {
  if (!value) throw new Error("Native origin missing");
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.origin !== value ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  ) {
    throw new Error("Invalid native origin");
  }
  return url;
}

export function nativeSecret(key: "ZIMAGE_SIGNING_KEY" | "ZIMAGE_AUTH_KEY") {
  const value = process.env[key];
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error("Missing native key");
  return value;
}

export function nativeConfigured(env: Record<string, string | undefined>) {
  try {
    if (!env.ZIMAGE_PUBLIC_ORIGIN) return false;
    nativeOrigin(env.ZIMAGE_PUBLIC_ORIGIN);
    return (
      !!env.ZIMAGE_DATABASE_URL &&
      !!env.ZIMAGE_STORAGE_ROOT?.startsWith("/") &&
      (env.ZIMAGE_SIGNING_KEY?.length ?? 0) >= 32 &&
      (env.ZIMAGE_AUTH_KEY?.length ?? 0) >= 32 &&
      !!env.AUTH_RATE_LIMIT_PEPPER
    );
  } catch {
    return false;
  }
}
