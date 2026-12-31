import { apiErrorSchema, publicConfigSchema, type PublicConfig } from '@zimage/domain';

import { nativeConfigured } from '../native/settings';
import { resolveSupabasePublicEnv } from '../../lib/supabase/env';

export function runtimeUnavailableResponse(): Response {
  const correlationId = crypto.randomUUID();
  return Response.json(apiErrorSchema.parse({
    code: 'service_not_ready',
    correlationId,
    message: '服务暂时不可用，请稍后重试。',
    retryable: true,
  }), {
    status: 503,
    headers: { 'cache-control': 'no-store', 'x-correlation-id': correlationId },
  });
}

/** Read the supplied runtime environment; never copy it into a wire response. */
export function readRuntimePublicConfig(environment: Record<string, string | undefined>): PublicConfig | null {
  const native = environment.ZIMAGE_BACKEND === 'native';
  if (native) {
    if (!nativeConfigured(environment)) return null;
  } else {
    try { resolveSupabasePublicEnv(environment); } catch { return null; }
  }

  // The existing CAPTCHA UI and server requirement both trim the site key.
  // A configured test key remains a test key; this endpoint proves no challenge.
  const captchaSiteKey = environment.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null;
  // Registration compares the accepted version against the raw server value.
  // Do not trim a nonblank version into one that the register route rejects.
  const legalVersion = environment.APPROVED_LEGAL_VERSION;
  const approvedLegalVersion = legalVersion?.trim() ? legalVersion : null;
  const parsed = publicConfigSchema.safeParse({
    schemaVersion: 1,
    formalAuth: true,
    dataMode: 'http',
    captchaSiteKey,
    approvedLegalVersion,
    registrationEnabled: captchaSiteKey !== null && approvedLegalVersion !== null &&
      (!native || !!(environment.ZIMAGE_TURNSTILE_SECRET && environment.ZIMAGE_SMTP_URL && environment.ZIMAGE_SMTP_FROM)),
  });
  return parsed.success ? parsed.data : null;
}

export function publicConfigResponse(): Response {
  // Keep these static references aligned with Proxy/Auth/Supabase: Next freezes
  // NEXT_PUBLIC_* in the backend build. Reading the whole runtime environment
  // could instead report stale startup flags after a release or rollback.
  // APPROVED_LEGAL_VERSION is server-only and deliberately stays request-time.
  const config = readRuntimePublicConfig({
    ZIMAGE_BACKEND: process.env.ZIMAGE_BACKEND,
    ZIMAGE_PUBLIC_ORIGIN: process.env.ZIMAGE_PUBLIC_ORIGIN,
    ZIMAGE_STORAGE_ROOT: process.env.ZIMAGE_STORAGE_ROOT,
    ZIMAGE_DATABASE_URL: process.env.ZIMAGE_DATABASE_URL,
    ZIMAGE_SIGNING_KEY: process.env.ZIMAGE_SIGNING_KEY,
    ZIMAGE_AUTH_KEY: process.env.ZIMAGE_AUTH_KEY,
    ZIMAGE_TURNSTILE_SECRET: process.env.ZIMAGE_TURNSTILE_SECRET,
    ZIMAGE_SMTP_URL: process.env.ZIMAGE_SMTP_URL,
    ZIMAGE_SMTP_FROM: process.env.ZIMAGE_SMTP_FROM,
    AUTH_RATE_LIMIT_PEPPER: process.env.AUTH_RATE_LIMIT_PEPPER,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    APPROVED_LEGAL_VERSION: process.env.APPROVED_LEGAL_VERSION,
  });
  return config
    ? Response.json(config, { headers: { 'cache-control': 'no-store' } })
    : runtimeUnavailableResponse();
}
