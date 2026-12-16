begin;

create extension if not exists pgtap with schema extensions;

select plan(28);

select has_table('private', 'provider_runtime_config', 'provider runtime configuration is private');
select has_table('private', 'runtime_flags', 'runtime flags are private');
select has_table('private', 'preview_usage_ledger', 'preview usage ledger is private');
select has_function(
  'public',
  'reserve_preview_usage',
  array['uuid', 'text', 'bigint', 'boolean', 'text', 'uuid'],
  'atomic preview reservation function exists'
);
select has_function(
  'public', 'commit_preview_usage', array['uuid', 'text'],
  'user-scoped reservation commit function exists'
);
select has_function(
  'public', 'release_preview_usage', array['uuid', 'text', 'uuid'],
  'owner-correlation reservation release function exists'
);
select has_function('public', 'prune_preview_usage', array[]::text[], 'bounded retention function exists');
select ok(
  not has_function_privilege(
    'authenticated',
    'public.reserve_preview_usage(uuid,text,bigint,boolean,text,uuid)',
    'execute'
  ),
  'authenticated users cannot reserve usage directly'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.reserve_preview_usage(uuid,text,bigint,boolean,text,uuid)',
    'execute'
  ),
  'service role can reserve usage after server authorization'
);
select is(public.assert_chat_provider_available('gpt-6.1-sol'), false, 'gpt-6.1-sol chat provider requires explicit enablement');
-- Retired providers have no runtime rows and stay unavailable.
select is(public.assert_chat_provider_available('openai'), false, 'openai image provider starts disabled');
select is(
  (select item ->> 'status' from jsonb_array_elements(public.get_provider_health()) item where item ->> 'provider' = 'gpt-6.1-sol'),
  'unavailable',
  'a disabled provider surfaces unavailable instead of degraded'
);

-- config.enabled remains the authoritative gate: a recent failure window must
-- not resurrect a provider whose runtime row is disabled.
insert into private.provider_health_windows
  (provider, window_start, total_count, error_count, state)
values
  ('gpt-6.1-sol', timezone('utc', now()), 10, 9, 'unavailable')
on conflict (provider, window_start) do update set state = excluded.state;
select is(
  public.assert_chat_provider_available('gpt-6.1-sol'),
  false,
  'a recent unavailable window cannot re-enable a disabled provider'
);
select is(
  (select item ->> 'status' from jsonb_array_elements(public.get_provider_health()) item where item ->> 'provider' = 'gpt-6.1-sol'),
  'unavailable',
  'a disabled provider stays unavailable regardless of recent samples'
);
select is(
  (select item ->> 'status' from jsonb_array_elements(public.get_provider_health()) item where item ->> 'provider' = 'openai'),
  'unavailable',
  'disabled image provider is reported unavailable'
);
select ok(
  exists (
    select 1 from pg_indexes
    where schemaname = 'private'
      and tablename = 'preview_usage_ledger'
      and indexdef like '%(user_id, metric, created_at)%'
  ),
  'per-user usage windows have a composite index'
);
select ok(
  exists (
    select 1 from pg_indexes
    where schemaname = 'private'
      and tablename = 'preview_usage_ledger'
      and indexdef like '%(metric, created_at)%'
  ),
  'global usage windows have a composite index'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.set_provider_runtime_enabled(text,boolean,text)',
    'execute'
  ),
  'authenticated users cannot enable a provider'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.set_runtime_flag(text,boolean)',
    'execute'
  ),
  'service role owns the emergency runtime switch'
);

insert into auth.users (id)
values
  ('00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000c2'),
  ('00000000-0000-0000-0000-0000000000c3');

select lives_ok(
  $$select public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c1', 'upload', 52428800, false,
    'upload-first', '10000000-0000-0000-0000-0000000000c1'
  )$$,
  'the exact 50 MB user upload boundary is allowed'
);
select is(
  public.release_preview_usage(
    '00000000-0000-0000-0000-0000000000c1',
    'upload-first',
    '10000000-0000-0000-0000-0000000000c1'
  ),
  true,
  'a failed upload releases its reservation'
);
select lives_ok(
  $$select public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c1', 'upload', 52428800, false,
    'upload-after-release', '10000000-0000-0000-0000-0000000000c2'
  )$$,
  'released upload bytes no longer consume the daily limit'
);

do $$
begin
  for index in 1..10 loop
    perform public.reserve_preview_usage(
      '00000000-0000-0000-0000-0000000000c2', 'session_create', 0, true,
      'session-' || index::text, gen_random_uuid()
    );
  end loop;
end;
$$;
select lives_ok(
  $$select public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c2', 'session_create', 0, true,
    'session-eleven', '10000000-0000-0000-0000-0000000000c3'
  )$$,
  'the eleventh UTC-day session is accepted'
);
select is(
  public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c2', 'session_create', 0, true,
    'session-eleven', '10000000-0000-0000-0000-0000000000c3'
  ),
  true,
  'replaying the eleventh creation does not reserve another session'
);
select is(
  (select count(*) from private.preview_usage_ledger
   where user_id = '00000000-0000-0000-0000-0000000000c2' and metric in ('write', 'session') and state <> 'released'),
  22::bigint,
  'all eleven sessions retain a single write and session reservation each'
);

do $$
begin
  for index in 1..60 loop
    perform public.reserve_preview_usage(
      '00000000-0000-0000-0000-0000000000c3', 'session_update', 0, false,
      'hour-write-' || index::text, gen_random_uuid()
    );
  end loop;
end;
$$;
select throws_ok(
  $$select public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c3', 'session_update', 0, false,
    'hour-write-61', '10000000-0000-0000-0000-0000000000c4'
  )$$,
  'P0001',
  'preview_quota_exceeded:write_hour',
  'the sixty-first hourly mutation is rejected'
);
select throws_ok(
  $$select public.reserve_preview_usage(
    '00000000-0000-0000-0000-0000000000c1', 'generation', 0, false,
    'generation-off', '10000000-0000-0000-0000-0000000000c5'
  )$$,
  'P0001',
  'feature_disabled:generation',
  'generation fails closed before any task is created'
);
select is(public.prune_preview_usage() >= 0, true, 'bounded usage cleanup is callable');

select * from finish();
rollback;
