import { describe, expect, it } from 'vitest';

import { resolveSupabasePublicEnv } from '@/lib/supabase/env';
import { resolveSupabaseServiceEnv } from '@/lib/supabase/service-env';

describe('Supabase Web boundary', () => {
  it('fails closed when HTTP mode is missing its public Supabase configuration', () => {
    expect(() => resolveSupabasePublicEnv({})).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it('accepts a publishable browser key and rejects a service-role JWT', () => {
    expect(resolveSupabasePublicEnv({
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_test_key',
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
    })).toEqual({
      publishableKey: 'sb_publishable_local_test_key',
      url: 'https://project.supabase.co',
    });

    const serviceRoleKey = [
      Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),
      Buffer.from('{"role":"service_role"}').toString('base64url'),
      'signature',
    ].join('.');
    expect(() => resolveSupabasePublicEnv({
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: serviceRoleKey,
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
    })).toThrow(/service_role/);
  });

  it('accepts elevated credentials only through the server-only key boundary', () => {
    expect(resolveSupabaseServiceEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_server_only_key',
    })).toEqual({
      secretKey: 'sb_secret_server_only_key',
      url: 'https://project.supabase.co',
    });
    expect(() => resolveSupabaseServiceEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_publishable_not_elevated',
    })).toThrow(/server-only/);

    const legacyServiceRoleKey = [
      Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),
      Buffer.from('{"role":"service_role"}').toString('base64url'),
      'signature',
    ].join('.');
    expect(() => resolveSupabaseServiceEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SECRET_KEY: legacyServiceRoleKey,
    })).toThrow(/sb_secret_/);
  });
});
