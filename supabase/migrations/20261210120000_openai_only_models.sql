-- OpenAI-only refactor & historical Sharp apparel cleanup.
-- Preserves all historical user tables and immutable historical price versions.
-- All runtime switches (provider_runtime_config, chat_usage_settings, credit_settings, commerce_package_settings) remain disabled.

-- 1. Drop deprecated Doubao and MiniMax relay objects.
drop trigger if exists doubao_chat_history_closed on public.sessions;
drop trigger if exists doubao_chat_history_deleted on public.sessions;
drop trigger if exists doubao_stage_content_closed on public.sessions;
drop trigger if exists doubao_stage_content_deleted on public.sessions;
drop trigger if exists doubao_optimized_receipt_terminal on private.credit_operations;

drop function if exists public.doubao_chat_relay(uuid, uuid, text, text, text);
drop function if exists private.doubao_chat_relay_before_token(uuid, uuid, text, text, text);
drop function if exists public.doubao_text_relay(uuid, uuid, text, text, jsonb);
drop function if exists private.clear_doubao_chat_history();
drop function if exists private.clear_doubao_stage_content();
drop function if exists private.clear_doubao_optimized_receipt();
drop function if exists public.recover_retired_text_operation(uuid, jsonb);

drop table if exists private.doubao_chat_calls;
drop table if exists private.doubao_stage_calls;

-- 2. Restore cleanup RPCs without Sharp apparel queries and drop apparel-only tables/functions.
create or replace function public.claim_cleanup_work()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.claim_cleanup_work_before_apparel();
$$;

create or replace function public.cleanup_worker_step(
  p_job_id uuid,
  p_job_type text,
  p_claim_token uuid,
  p_operation text,
  p_error_code text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.cleanup_worker_step_before_apparel(p_job_id, p_job_type, p_claim_token, p_operation, p_error_code);
$$;

revoke all on function public.claim_cleanup_work(), public.cleanup_worker_step(uuid, text, uuid, text, text)
from public, anon, authenticated;
grant execute on function public.claim_cleanup_work(), public.cleanup_worker_step(uuid, text, uuid, text, text)
to service_role;

delete from private.cleanup_jobs where job_type = 'apparel_expiry';
alter table private.cleanup_jobs drop constraint cleanup_jobs_type_check;
alter table private.cleanup_jobs add constraint cleanup_jobs_type_check
  check (job_type in ('session_delete', 'generation_expiry', 'reference_expiry'));

create or replace function private.claim_cleanup_job()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target private.cleanup_jobs%rowtype;
  objects jsonb;
begin
  insert into private.cleanup_jobs (job_type, target_id)
  select 'generation_expiry', id from public.generations
  where asset_status = 'active' and asset_expires_at <= timezone('utc', now())
  on conflict (job_type, target_id) do nothing;

  insert into private.cleanup_jobs (job_type, target_id)
  select 'reference_expiry', id from public.reference_uploads
  where status = 'active' and upload_expires_at <= timezone('utc', now())
  on conflict (job_type, target_id) do nothing;

  select * into target
  from private.cleanup_jobs
  where (
      status in ('pending', 'failed')
      or (status = 'processing' and updated_at <= timezone('utc', now()) - interval '5 minutes')
    )
    and attempts < 5
    and next_run_at <= timezone('utc', now())
  order by next_run_at, created_at
  for update skip locked
  limit 1;
  if target.id is null then return null; end if;

  update private.cleanup_jobs
  set status = 'processing', attempts = attempts + 1, error_code = null
  where id = target.id
  returning * into target;

  if target.job_type = 'session_delete' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into objects
    from (
      select jsonb_build_object('bucket', storage_bucket, 'path', storage_path) item
      from public.reference_uploads where session_id = target.target_id and status <> 'deleted'
      union all
      select jsonb_build_object('bucket', generations.storage_bucket, 'path', generations.storage_path)
      from public.generations
      join public.generation_batches on generation_batches.id = generations.batch_id
      where generation_batches.session_id = target.target_id and generations.storage_path is not null
    ) paths;
  elsif target.job_type = 'generation_expiry' then
    select coalesce(jsonb_agg(jsonb_build_object('bucket', storage_bucket, 'path', storage_path)), '[]'::jsonb)
    into objects from public.generations where id = target.target_id and storage_path is not null;
  else
    select coalesce(jsonb_agg(jsonb_build_object('bucket', storage_bucket, 'path', storage_path)), '[]'::jsonb)
    into objects from public.reference_uploads where id = target.target_id and status = 'active';
  end if;

  return jsonb_build_object(
    'attempt', target.attempts,
    'jobId', target.id,
    'jobType', target.job_type,
    'objects', objects,
    'targetId', target.target_id
  );
end;
$$;

create or replace function private.complete_cleanup_job(p_job_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target private.cleanup_jobs%rowtype;
begin
  perform 1 from private.cleanup_jobs where id = p_job_id for update;
  if exists(
    select 1 from private.cleanup_jobs
    where id = p_job_id and claim_token is not null
      and (claim_token::text is distinct from current_setting('zimage.cleanup_token', true) or lease_until <= clock_timestamp())
  ) then
    raise exception 'cleanup_lease_lost';
  end if;
  select * into target from private.cleanup_jobs where id = p_job_id and status = 'processing' for update;
  if target.id is null then return false; end if;

  if target.job_type = 'session_delete' then
    if to_regclass('langgraph.checkpoints') is not null then
      execute 'delete from langgraph.checkpoint_writes where thread_id = $1' using target.target_id::text;
      execute 'delete from langgraph.checkpoint_blobs where thread_id = $1' using target.target_id::text;
      execute 'delete from langgraph.checkpoints where thread_id = $1' using target.target_id::text;
    end if;
    delete from public.sessions where id = target.target_id and status = 'deleting';
  elsif target.job_type = 'generation_expiry' then
    update public.generations
    set asset_status = 'expired', storage_bucket = null, storage_path = null
    where id = target.target_id and asset_status = 'active';
  else
    update public.reference_uploads set status = 'expired'
    where id = target.target_id and status = 'active';
  end if;

  update private.cleanup_jobs set status = 'completed', error_code = null where id = target.id;
  return true;
end;
$$;

create or replace function public.claim_account_cleanup_job()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target private.account_cleanup_jobs%rowtype;
  objects jsonb;
begin
  update private.account_cleanup_jobs
  set status = 'failed', error_code = 'cleanup_lease_exhausted', updated_at = clock_timestamp()
  where status = 'processing' and attempts >= 5
    and coalesce(lease_until, updated_at + interval '5 minutes') <= clock_timestamp();

  select * into target
  from private.account_cleanup_jobs
  where (status in ('pending', 'failed')
      or (status = 'processing' and coalesce(lease_until, updated_at + interval '5 minutes') <= clock_timestamp()))
    and attempts < 5 and next_run_at <= clock_timestamp()
  order by next_run_at
  for update skip locked
  limit 1;
  if target.user_id is null then return null; end if;

  update private.account_cleanup_jobs
  set status = 'processing', attempts = attempts + 1, updated_at = clock_timestamp(),
    claim_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '120 seconds', error_code = null
  where user_id = target.user_id
  returning * into target;

  select coalesce(jsonb_agg(item), '[]'::jsonb) into objects from (
    select jsonb_build_object('bucket', storage_bucket, 'path', storage_path) item
    from public.reference_uploads where user_id = target.user_id and status <> 'deleted'
    union all
    select jsonb_build_object('bucket', g.storage_bucket, 'path', g.storage_path)
    from public.generations g join public.generation_batches b on b.id = g.batch_id
    where b.user_id = target.user_id and g.storage_path is not null
    union all
    select jsonb_build_object('bucket', 'generated', 'path', storage_path)
    from private.generation_work where user_id = target.user_id and storage_path is not null
  ) paths;

  return jsonb_build_object(
    'attempt', target.attempts,
    'jobId', target.user_id,
    'jobType', 'account_delete',
    'objects', objects,
    'targetId', target.user_id,
    'claimToken', target.claim_token
  );
end;
$$;

drop trigger if exists apparel_asset_retain_intent on public.apparel_assets;
drop function if exists public.apparel_dispatch(uuid, text, uuid, jsonb, text, uuid);
drop function if exists private.apparel_validate(jsonb);
drop function if exists private.apparel_task_json(uuid);
drop function if exists private.apparel_assets_json(uuid);
drop function if exists private.apparel_intent_live(uuid);
drop function if exists private.retain_apparel_storage_intent();
drop table if exists private.apparel_selections;
drop table if exists private.apparel_access_usage;
drop table if exists private.apparel_storage_intents;
drop table if exists public.apparel_assets;
drop table if exists public.apparel_runs;

-- 3. Add OpenAI non-streaming stage/optimize relay table, RPC, and cleanup triggers.
create table private.openai_stage_calls (
  operation_id uuid not null references private.credit_operations(id) on delete cascade,
  stage text not null check (stage in ('analysis', 'planning', 'optimize')),
  claim_id text not null,
  payload_hash text not null,
  status text not null check (status in ('claimed', 'result')),
  receipt jsonb,
  created_at timestamptz not null default now(),
  primary key (operation_id, stage)
);
alter table private.openai_stage_calls enable row level security;
revoke all on private.openai_stage_calls from public, anon, authenticated, service_role;

create function public.openai_text_relay(
  p_user_id uuid,
  p_request_id uuid,
  p_operation text,
  p_action text,
  p_payload jsonb default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op private.credit_operations%rowtype;
  c private.openai_stage_calls%rowtype;
  o record;
  q record;
  st jsonb;
  refs jsonb := '[]';
  claim text;
  model text;
  budget integer;
  item jsonb;
  sid uuid;
begin
  perform 1 from public.account_profiles a join auth.users u on u.id = a.user_id
  where a.user_id = p_user_id and a.status = 'active' and u.email_confirmed_at is not null
    and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  for update of a;
  if not found then raise exception 'unauthorized'; end if;

  if p_operation = 'optimize' then
    select * into op from private.credit_operations
    where user_id = p_user_id and business_key = 'text:' || p_request_id for update;
    if not found or op.operation <> 'optimize' or op.model <> 'gpt-6.1-sol' then
      raise exception 'relay_not_authorized';
    end if;
    claim := p_request_id::text;
    model := 'gpt-6.1-sol';
    budget := 8000;
  else
    if p_operation not in ('analysis', 'planning') then
      raise exception 'relay_not_authorized';
    end if;
    select * into o from private.commerce_package_orders
    where user_id = p_user_id and id = p_request_id for update;
    if not found then raise exception 'relay_not_authorized'; end if;
    select * into op from private.credit_operations where id = o.operation_id for update;
    select * into q from private.commerce_package_quotes where id = o.quote_id;
    select j into st from jsonb_array_elements(o.state->'stages') j where j->>'key' = p_operation;
    claim := p_payload->>'claimId';
    sid := o.session_id;
    if claim is null or st->>'claimId' is distinct from claim then
      raise exception 'relay_not_authorized';
    end if;
    model := o.state #>> array['quote', 'costs', case when p_operation = 'analysis' then 'visionModel' else 'plannerModel' end];
    if model is distinct from 'gpt-6.1-sol' then
      raise exception 'relay_not_authorized';
    end if;
    budget := (o.state #>> array['quote', 'costs', case when p_operation = 'analysis' then 'visionMaxOutputTokens' else 'plannerMaxOutputTokens' end])::integer;
    if p_operation = 'analysis' then refs := q.reference_binding; end if;
  end if;

  select * into c from private.openai_stage_calls
  where operation_id = op.id and stage = p_operation for update;

  if p_action = 'reject_not_started' then
    if p_operation <> 'optimize' or c.operation_id is not null or op.status <> 'processing' then
      raise exception 'relay_result_pending';
    end if;
    item := jsonb_build_object('requestId', p_request_id, 'operation', 'optimize', 'model', 'gpt-6.1-sol', 'input', p_payload->'input');
    if op.request_hash is distinct from md5(item::text) then
      raise exception 'idempotency_conflict';
    end if;
    perform public.credit_dispatch(p_user_id, 'text_refund', jsonb_build_object('requestId', p_request_id, 'reason', 'Edge configuration rejected before supplier attempt'));
    return jsonb_build_object('notStarted', true);
  end if;

  if p_action = 'read' then
    if c.operation_id is null or c.claim_id is distinct from claim or c.status <> 'result' or c.receipt is null then
      raise exception 'relay_result_pending';
    end if;
    return jsonb_build_object('action', 'replay', 'receipt', c.receipt);
  end if;

  if p_action = 'result' then
    if c.operation_id is null or c.claim_id is distinct from claim or c.payload_hash is distinct from p_payload->>'payloadHash'
      or jsonb_typeof(p_payload->'receipt') is distinct from 'object'
      or length(coalesce(p_payload #>> '{receipt,text}', '')) not between 1 and 40000 then
      raise exception 'relay_result_invalid';
    end if;
    if c.status = 'result' then
      if c.receipt is distinct from p_payload->'receipt' then
        raise exception 'idempotency_conflict';
      end if;
      return jsonb_build_object('saved', true);
    end if;
    if op.status not in ('processing', 'needs_review', 'reserved') then
      raise exception 'relay_result_pending';
    end if;
    if sid is not null and not exists(
      select 1 from public.sessions where id = sid and user_id = p_user_id and status = 'active'
    ) then
      raise exception 'session_not_found';
    end if;
    update private.openai_stage_calls set status = 'result', receipt = p_payload->'receipt'
    where operation_id = op.id and stage = p_operation;
    return jsonb_build_object('saved', true);
  end if;

  if p_action not in ('claim', 'inspect') then
    raise exception 'invalid_relay_action';
  end if;

  if c.operation_id is not null then
    if c.claim_id is distinct from claim or c.payload_hash is distinct from p_payload->>'payloadHash' then
      raise exception 'idempotency_conflict';
    end if;
    if c.status = 'result' then
      return jsonb_build_object('action', 'replay', 'receipt', c.receipt);
    end if;
    raise exception 'relay_result_pending';
  end if;

  if coalesce(p_payload->>'payloadHash', '') !~ '^[a-f0-9]{64}$'
    or not exists(select 1 from private.credit_ledger where operation_id = op.id and kind = 'reserve' and amount_minor = op.amount_minor) then
    raise exception 'relay_not_authorized';
  end if;

  if p_operation = 'optimize' then
    if op.status <> 'processing' or not public.assert_chat_provider_available('gpt-6.1-sol') then
      raise exception 'relay_not_authorized';
    end if;
    item := jsonb_build_object('requestId', p_request_id, 'operation', 'optimize', 'model', 'gpt-6.1-sol', 'input', p_payload->'input');
    if op.request_hash is distinct from md5(item::text) then
      raise exception 'idempotency_conflict';
    end if;
  else
    perform 1 from public.sessions where id = sid and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
    if o.settled or o.state->>'status' <> 'active' or st->>'status' <> 'processing' or op.status <> 'reserved' then
      raise exception 'relay_not_authorized';
    end if;
    if private.commerce_package_config() is null then
      raise exception 'package_configuration_missing';
    end if;
    if p_operation = 'planning' and (
      o.state->'review' is null
      or not exists(select 1 from jsonb_array_elements(o.state->'stages') j where j->>'key' = 'analysis' and j->>'status' = 'succeeded')
    ) then
      raise exception 'facts_confirmation_required';
    end if;
    if p_operation = 'analysis' and p_payload->'references' is distinct from refs then
      raise exception 'reference_forbidden';
    end if;
    if exists(
      select 1 from jsonb_array_elements(q.reference_binding) j
      where not exists(
        select 1 from public.reference_uploads u
        where u.id = (j->>'id')::uuid and u.user_id = p_user_id and u.session_id = sid
          and u.status = 'active' and u.write_state = 'ready' and u.upload_expires_at > clock_timestamp()
          and u.storage_bucket = 'uploads' and starts_with(u.storage_path, p_user_id::text || '/' || sid::text || '/references/')
      )
    ) then
      raise exception 'reference_expired_or_forbidden';
    end if;
  end if;

  if p_action = 'inspect' then
    return jsonb_build_object('action', 'ready', 'model', model, 'maxOutputTokens', budget, 'references', refs);
  end if;

  insert into private.openai_stage_calls values (op.id, p_operation, claim, p_payload->>'payloadHash', 'claimed', null, now());
  return jsonb_build_object('action', 'start', 'model', model, 'maxOutputTokens', budget, 'references', refs);
end;
$$;
revoke all on function public.openai_text_relay(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.openai_text_relay(uuid, uuid, text, text, jsonb) to service_role;

create function private.clear_openai_stage_content()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if TG_OP = 'DELETE' or new.status <> 'active' then
    update private.openai_stage_calls c set receipt = null
    from private.credit_operations o
    where c.operation_id = o.id and o.session_id = old.id;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.clear_openai_stage_content() from public, anon, authenticated, service_role;
create trigger openai_stage_content_closed after update of status on public.sessions for each row execute function private.clear_openai_stage_content();
create trigger openai_stage_content_deleted before delete on public.sessions for each row execute function private.clear_openai_stage_content();

create function private.clear_openai_optimized_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.operation = 'optimize' and (new.status = 'refunded' or (new.status in ('result', 'succeeded') and new.result is not null)) then
    update private.openai_stage_calls set receipt = null where operation_id = new.id and stage = 'optimize';
  end if;
  return new;
end;
$$;
revoke all on function private.clear_openai_optimized_receipt() from public, anon, authenticated, service_role;
create trigger openai_optimized_receipt_terminal after update of status, result on private.credit_operations for each row execute function private.clear_openai_optimized_receipt();

-- 4. Narrow OpenAI chat relay & provider diagnostics to gpt-6.1-sol only.
create or replace function private.openai_chat_relay_before_token(
  p_user_id uuid,
  p_request_id uuid,
  p_model text,
  p_action text,
  p_content text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op private.credit_operations%rowtype;
  c private.openai_chat_calls%rowtype;
  messages jsonb;
begin
  perform 1 from public.account_profiles a join auth.users u on u.id = a.user_id
  where a.user_id = p_user_id and a.status = 'active' and u.email_confirmed_at is not null
    and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  for update of a;
  if not found then raise exception 'unauthorized'; end if;

  select * into op from private.credit_operations
  where user_id = p_user_id and business_key = 'text:' || p_request_id for update;
  if not found or op.operation <> 'chat' or op.model is distinct from p_model or p_model <> 'gpt-6.1-sol' then
    raise exception 'relay_not_authorized';
  end if;

  if p_action = 'claim' then
    if op.result is not null and op.status in ('result', 'succeeded', 'needs_review') then
      return jsonb_build_object('action', 'replay', 'content', op.result->>'content');
    end if;
    if op.status <> 'processing' or not public.assert_chat_provider_available(p_model)
      or not exists(select 1 from private.credit_ledger where operation_id = op.id and kind = 'reserve' and amount_minor = op.amount_minor) then
      raise exception 'relay_not_authorized';
    end if;
    perform 1 from public.sessions where id = op.session_id and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
    if exists(select 1 from private.openai_chat_calls where operation_id = op.id) then
      raise exception 'relay_result_pending';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('role', x.role, 'content', x.text) order by x.sequence), '[]') into messages
    from (
      select role, text, sequence from public.timeline_items
      where session_id = op.session_id
        and sequence <= (select sequence from public.timeline_items where id = (op.started->>'userMessageId')::uuid and session_id = op.session_id)
        and kind = 'message' and role in ('user', 'assistant')
      order by sequence desc limit 20
    ) x;
    if jsonb_array_length(messages) = 0 then raise exception 'relay_history_missing'; end if;
    insert into private.openai_chat_calls values (op.id, 'claimed', messages, now());
    return jsonb_build_object('action', 'start', 'model', op.model, 'messages', messages);
  elsif p_action = 'result' then
    select * into c from private.openai_chat_calls where operation_id = op.id for update;
    if not found or length(coalesce(p_content, '')) not between 1 and 64000 then
      raise exception 'relay_result_invalid';
    end if;
    if c.status = 'result' then
      if op.result->>'content' is distinct from p_content then raise exception 'idempotency_conflict'; end if;
      return jsonb_build_object('saved', true);
    end if;
    if op.status not in ('processing', 'needs_review') then raise exception 'relay_result_pending'; end if;
    perform public.credit_dispatch(p_user_id, 'text_result', jsonb_build_object('requestId', p_request_id, 'result', jsonb_build_object('content', p_content)));
    update private.openai_chat_calls set status = 'result', messages = '[]' where operation_id = op.id;
    return jsonb_build_object('saved', true);
  end if;
  raise exception 'invalid_relay_action';
end;
$$;
revoke all on function private.openai_chat_relay_before_token(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;

create or replace function public.openai_chat_relay(
  p_user_id uuid,
  p_request_id uuid,
  p_model text,
  p_action text,
  p_content text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  u private.chat_usage_operations%rowtype;
  op private.credit_operations%rowtype;
  payload jsonb;
begin
  perform 1 from public.account_profiles a join auth.users b on b.id = a.user_id
  where a.user_id = p_user_id and a.status = 'active' and b.email_confirmed_at is not null
    and not b.is_anonymous and b.deleted_at is null and (b.banned_until is null or b.banned_until <= now())
  for update of a;
  if not found then raise exception 'unauthorized'; end if;

  select * into op from private.credit_operations
  where user_id = p_user_id and business_key = 'text:' || p_request_id for update;
  if op.id is null or op.operation <> 'chat' or op.model is distinct from p_model or p_model <> 'gpt-6.1-sol' then
    raise exception 'relay_not_authorized';
  end if;
  select * into u from private.chat_usage_operations where operation_id = op.id for update;

  if p_action = 'inspect' then
    if u.operation_id is null then return jsonb_build_object('action', 'legacy'); end if;
    if op.status <> 'processing' or not public.assert_chat_provider_available(p_model)
      or exists(select 1 from private.openai_chat_calls where operation_id = op.id) then
      return jsonb_build_object('action', 'claimed');
    end if;
    perform 1 from public.sessions where id = op.session_id and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('role', x.role, 'content', x.text) order by x.sequence), '[]') into r
    from (
      select role, text, sequence from public.timeline_items
      where session_id = op.session_id
        and sequence <= (select sequence from public.timeline_items where id = (op.started->>'userMessageId')::uuid and session_id = op.session_id)
        and kind = 'message' and role in ('user', 'assistant')
      order by sequence desc limit 20
    ) x;
    return jsonb_build_object(
      'action', 'ready', 'messages', r, 'physicalModel', u.tariff->>'requestModel',
      'billingMode', 'usage_capped', 'maxInputTokens', (u.tariff->>'maxInputTokens')::integer,
      'maxOutputTokens', (u.tariff->>'maxOutputTokens')::integer, 'meteringVersion', u.tariff->'meteringVersion',
      'serviceTier', u.tariff->'serviceTier', 'cacheTtl', u.tariff->'cacheTtl'
    );
  end if;

  if p_action = 'reject_not_started' and u.operation_id is not null then
    if op.status <> 'processing' or exists(select 1 from private.openai_chat_calls where operation_id = op.id) then
      raise exception 'relay_result_pending';
    end if;
    perform public.credit_dispatch(p_user_id, 'text_refund', jsonb_build_object('requestId', p_request_id, 'reason', 'Verified rejection before supplier attempt'));
    return jsonb_build_object('notStarted', true);
  end if;

  if p_action = 'usage_result' then
    payload := p_content::jsonb;
    if u.operation_id is null then
      return private.openai_chat_relay_before_token(p_user_id, p_request_id, p_model, 'result', payload->>'content');
    end if;
    if u.receipt is not null and u.receipt is distinct from payload->'receipt' then
      raise exception 'idempotency_conflict';
    end if;
    r := private.openai_chat_relay_before_token(p_user_id, p_request_id, p_model, 'result', payload->>'content');
    update private.chat_usage_operations set receipt = payload->'receipt' where operation_id = op.id;
    return r;
  end if;

  if p_action = 'result' and u.operation_id is not null then
    raise exception 'token_receipt_required';
  end if;

  r := private.openai_chat_relay_before_token(p_user_id, p_request_id, p_model, p_action, p_content);
  if p_action = 'claim' and r->>'action' = 'start' and u.operation_id is not null then
    return r || jsonb_build_object(
      'billingMode', 'usage_capped', 'physicalModel', u.tariff->>'requestModel',
      'maxInputTokens', (u.tariff->>'maxInputTokens')::integer, 'maxOutputTokens', (u.tariff->>'maxOutputTokens')::integer,
      'meteringVersion', u.tariff->'meteringVersion', 'serviceTier', u.tariff->'serviceTier', 'cacheTtl', u.tariff->'cacheTtl'
    );
  end if;
  return r;
end;
$$;

delete from private.provider_diagnostic_attempts where slot <> 'sol';
alter table private.provider_diagnostic_attempts drop constraint provider_diagnostic_attempts_slot_check;
alter table private.provider_diagnostic_attempts add constraint provider_diagnostic_attempts_slot_check check (slot in ('sol'));

create or replace function public.provider_diagnostic(
  p_campaign_id uuid,
  p_slot text,
  p_action text,
  p_result jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c private.provider_diagnostic_campaigns%rowtype;
  a private.provider_diagnostic_attempts%rowtype;
  model text := 'gpt-6.1-sol';
  r jsonb;
  valid boolean := true;
  k text;
  input_n bigint;
  output_n bigint;
  cached_n bigint;
  write_n bigint;
  total_n bigint;
  cost_n bigint;
begin
  if p_campaign_id is null or p_slot is distinct from 'sol' or p_action is null or p_action not in ('claim', 'status', 'record') then
    raise exception 'invalid_diagnostic_request';
  end if;
  select * into c from private.provider_diagnostic_campaigns where id = p_campaign_id for update;
  if not found then raise exception 'diagnostic_not_approved'; end if;
  select * into a from private.provider_diagnostic_attempts where campaign_id = p_campaign_id and slot = p_slot;

  if p_action = 'claim' and a.campaign_id is null then
    if c.state <> 'armed' or c.approved_at > clock_timestamp() or c.expires_at <= clock_timestamp() then
      raise exception 'diagnostic_not_approved';
    end if;
    insert into private.provider_diagnostic_attempts (campaign_id, slot, state) values (p_campaign_id, p_slot, 'claimed');
    return jsonb_build_object(
      'action', 'start', 'profile', 'openai-small-v1', 'model', model,
      'maxInputTokens', 2048, 'maxOutputTokens', 128,
      'requestSha256', 'f3fc239e3c8ebbd11da567e991db1dfb8e0308a38d5d7e421562ed79662fa478'
    );
  end if;

  if p_action = 'record' then
    if a.campaign_id is null then raise exception 'diagnostic_not_started'; end if;
    if a.state <> 'claimed' then
      if not (a.state = 'verified' and p_result = jsonb_build_object('outcome', 'verified', 'receipt', a.receipt))
        and not (a.state = 'needs_review' and p_result = jsonb_build_object('outcome', 'uncertain', 'reason', a.reason)) then
        raise exception 'diagnostic_terminal_conflict';
      end if;
    else
      r := p_result->'receipt';
      valid := coalesce(jsonb_typeof(p_result) = 'object' and p_result->>'outcome' = 'verified' and jsonb_typeof(r) = 'object', false);
      if valid then
        valid := (select count(*) = 10 and bool_and(key in ('providerRequestId', 'resolvedModel', 'serviceTier', 'requestedCacheTtl', 'inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'cacheWriteTokens', 'finishReason')) from jsonb_object_keys(r) key)
          and (select count(*) = 2 and bool_and(key in ('outcome', 'receipt')) from jsonb_object_keys(p_result) key);
        valid := valid and jsonb_typeof(r->'providerRequestId') = 'string'
          and (r->>'providerRequestId') ~ '^[a-zA-Z0-9_.:-]{1,200}$'
          and r->>'resolvedModel' = model and r->>'serviceTier' = 'default'
          and r->>'requestedCacheTtl' = '30m' and r->>'finishReason' in ('stop', 'length');
        foreach k in array array['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'cacheWriteTokens'] loop
          if coalesce(jsonb_typeof(r->k) <> 'number' or (r->>k) !~ '^(0|[1-9][0-9]{0,6})$', true) then valid := false; end if;
        end loop;
      end if;
      if coalesce(valid, false) then
        input_n := (r->>'inputTokens')::bigint;
        output_n := (r->>'outputTokens')::bigint;
        cached_n := (r->>'cachedInputTokens')::bigint;
        write_n := (r->>'cacheWriteTokens')::bigint;
        total_n := (r->>'totalTokens')::bigint;
        valid := input_n <= 2048 and output_n <= 128 and cached_n + write_n <= input_n and total_n = input_n + output_n;
      end if;
      if coalesce(valid, false) then
        cost_n := ceil((input_n - cached_n - write_n) * 2 + cached_n * 0.1 + write_n * 2.5 + output_n * 10);
        update private.provider_diagnostic_attempts
        set state = 'verified', finished_at = clock_timestamp(), receipt = r, estimated_usd_micros = cost_n
        where campaign_id = p_campaign_id and slot = p_slot;
        update private.provider_diagnostic_campaigns set state = 'complete' where id = p_campaign_id;
      else
        update private.provider_diagnostic_attempts
        set state = 'needs_review', finished_at = clock_timestamp(),
          reason = case
            when p_result = jsonb_build_object('outcome', 'uncertain', 'reason', 'profile_mismatch') then 'profile_mismatch'
            when p_result = jsonb_build_object('outcome', 'uncertain', 'reason', 'provider_evidence_unverified') then 'provider_evidence_unverified'
            else 'invalid_receipt'
          end
        where campaign_id = p_campaign_id and slot = p_slot;
        update private.provider_diagnostic_campaigns set state = 'halted' where id = p_campaign_id;
      end if;
    end if;
  end if;

  select * into c from private.provider_diagnostic_campaigns where id = p_campaign_id;
  select * into a from private.provider_diagnostic_attempts where campaign_id = p_campaign_id and slot = p_slot;
  return jsonb_build_object(
    'action', 'status', 'campaignId', p_campaign_id, 'slot', p_slot, 'state', c.state,
    'attemptState', coalesce(a.state, 'not_started'), 'receipt', a.receipt, 'estimatedUsdMicros', a.estimated_usd_micros
  );
end;
$$;

-- 5. Restrict provider_runtime_config to OpenAI providers & update generation worker scheduling.
delete from private.provider_runtime_config where provider not in ('openai', 'gpt-6.1-sol');
alter table private.provider_runtime_config drop constraint provider_runtime_config_provider_check;
alter table private.provider_runtime_config add constraint provider_runtime_config_provider_check
  check (provider in ('openai', 'gpt-6.1-sol'));

create or replace function private.schedule_generation_worker()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  enabled_image_provider_count integer;
  existing_job_id bigint;
  generation_is_enabled boolean;
  scheduled_job_id bigint;
  secret_count integer;
begin
  select enabled into generation_is_enabled
  from private.runtime_flags
  where flag = 'generation_enabled';
  if generation_is_enabled is distinct from true then
    raise exception using errcode = 'P0001', message = 'generation_schedule_disabled';
  end if;

  select count(*) into enabled_image_provider_count
  from private.provider_runtime_config
  where provider = 'openai' and enabled;
  if enabled_image_provider_count < 1 then
    raise exception using errcode = 'P0001', message = 'generation_schedule_provider_missing';
  end if;

  select count(distinct name) into secret_count
  from vault.decrypted_secrets
  where name in ('zimage_project_url', 'zimage_secret_key', 'zimage_worker_cron_secret')
    and nullif(btrim(decrypted_secret), '') is not null;
  if secret_count <> 3 then
    raise exception using errcode = 'P0001', message = 'generation_schedule_vault_secrets_missing';
  end if;

  select jobid into existing_job_id from cron.job where jobname = 'zimage-generation-worker';
  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  scheduled_job_id := cron.schedule(
    'zimage-generation-worker',
    '* * * * *',
    $command$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'zimage_project_url')
          || '/functions/v1/generation-worker',
        headers := jsonb_build_object(
          'apikey', (
            select decrypted_secret from vault.decrypted_secrets where name = 'zimage_secret_key'
          ),
          'Content-Type', 'application/json',
          'x-worker-secret', (
            select decrypted_secret from vault.decrypted_secrets where name = 'zimage_worker_cron_secret'
          )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 120000
      );
    $command$
  );
  return scheduled_job_id;
end;
$$;

-- 6. Update image, commerce, and A+ package admission RPCs to OpenAI-only (5 ratios, 1K, <=10 refs, A+ dimensions).
create or replace function private.submit_image_generation(
  p_user_id uuid,
  p_session_id uuid,
  p_prompt text,
  p_provider text,
  p_model text,
  p_config jsonb,
  p_source text,
  p_parent_batch_id uuid,
  p_skill_id text,
  p_skill_version text,
  p_idempotency_key text,
  p_request_hash text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  current_reserved integer;
  existing_hash text;
  existing_session_id uuid;
  generation_count integer;
  v_generation_id uuid;
  reference_count integer;
  v_session_id uuid;
  utc_day_start timestamptz;
begin
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'user_id_required';
  end if;
  if p_source not in ('direct', 'chat_tool') then
    raise exception using errcode = '22023', message = 'invalid_generation_source';
  end if;
  if jsonb_typeof(p_config) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_generation_config';
  end if;
  if (
    select state from private.provider_health_windows
    where provider = p_provider
      and window_start >= timezone('utc', now()) - interval '10 minutes'
    order by window_start desc
    limit 1
  ) = 'unavailable' then
    raise exception using errcode = 'P0001', message = 'provider_unavailable';
  end if;

  generation_count := (p_config ->> 'count')::integer;
  if generation_count not between 1 and 4
    or p_config ->> 'aspectRatio' not in ('1:1', '3:4', '4:3', '9:16', '16:9')
    or p_config ->> 'resolution' not in ('1K', '2K') then
    raise exception using errcode = '22023', message = 'invalid_generation_config';
  end if;

  select generation_batches.id, generation_batches.session_id, generation_batches.request_hash
  into v_batch_id, existing_session_id, existing_hash
  from public.generation_batches
  where generation_batches.user_id = p_user_id
    and generation_batches.idempotency_key = p_idempotency_key;

  if v_batch_id is not null then
    if existing_hash <> p_request_hash then
      raise exception using errcode = '23505', message = 'idempotency_conflict';
    end if;
    return jsonb_build_object(
      'batchId', v_batch_id,
      'deduplicated', true,
      'sessionId', existing_session_id,
      'status', 'pending'
    );
  end if;

  -- Check only new work: committed submissions above keep their original IDs.
  if (
    p_provider = 'openai'
    and p_model in ('gpt-image-2.6-flare', 'gpt-image-2.6-sunburst')
    and p_config->>'resolution' = '1K'
    and p_config->>'aspectRatio' in ('1:1', '3:4', '4:3', '9:16', '16:9')
    and ((not (p_config ? 'targetWidth') and not (p_config ? 'targetHeight'))
      or ((p_config->>'targetWidth') ~ '^[1-9][0-9]{0,3}$' and (p_config->>'targetHeight') ~ '^[1-9][0-9]{0,3}$'
        and (p_config->>'targetWidth')::integer <= 8192 and (p_config->>'targetHeight')::integer <= 8192))
  ) is distinct from true then
    raise exception using errcode = '22023', message = 'image_model_upgrade_required';
  end if;

  if not coalesce((select enabled from private.provider_runtime_config where provider = p_provider), false) then
    raise exception using errcode = 'P0001', message = 'provider_unavailable';
  end if;

  if p_session_id is null then
    insert into public.sessions (user_id, title)
    values (p_user_id, left(btrim(p_prompt), 100))
    returning id into v_session_id;
  else
    select sessions.id into v_session_id
    from public.sessions
    where id = p_session_id and user_id = p_user_id and status = 'active'
    for update;
    if v_session_id is null then
      raise exception using errcode = '42501', message = 'session_not_found';
    end if;
  end if;

  if p_config ? 'referenceIds' then
    if jsonb_typeof(p_config -> 'referenceIds') <> 'array'
      or jsonb_array_length(p_config -> 'referenceIds') > (case when p_skill_id = 'commerce' then 10 else 4 end) then
      raise exception using errcode = '22023', message = 'invalid_references';
    end if;
    select count(*) into reference_count
    from public.reference_uploads
    where id in (
      select value::uuid from jsonb_array_elements_text(p_config -> 'referenceIds')
    )
      and user_id = p_user_id
      and reference_uploads.session_id = v_session_id
      and status = 'active'
      and upload_expires_at > timezone('utc', now());
    if reference_count <> jsonb_array_length(p_config -> 'referenceIds') then
      raise exception using errcode = '22023', message = 'reference_expired_or_forbidden';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || timezone('utc', now())::date::text, 0));
  utc_day_start := date_trunc('day', timezone('utc', now())) at time zone 'UTC';
  select coalesce(sum(case when entry_type = 'reserve' then amount when entry_type = 'release' then -amount else 0 end), 0)
  into current_reserved
  from private.quota_ledger
  where user_id = p_user_id and created_at >= utc_day_start;

  if current_reserved + generation_count > (case when p_skill_id = 'commerce' and coalesce((select enabled from private.credit_settings where singleton), false) then 640 else 30 end) then
    raise exception using errcode = 'P0001', message = 'quota_exceeded';
  end if;

  v_batch_id := gen_random_uuid();
  insert into public.generation_batches (
    id, user_id, session_id, source, prompt, provider, model, config,
    parent_batch_id, skill_id, skill_version, idempotency_key, request_hash, correlation_id
  ) values (
    v_batch_id, p_user_id, v_session_id, p_source, btrim(p_prompt), p_provider, p_model, p_config,
    p_parent_batch_id, p_skill_id, p_skill_version, p_idempotency_key, p_request_hash, p_correlation_id
  );

  insert into public.timeline_items (session_id, kind, batch_id, status)
  values (v_session_id, 'generation', v_batch_id, 'pending');

  for generation_index in 1..generation_count loop
    v_generation_id := gen_random_uuid();
    insert into public.generations (
      id, batch_id, provider, model, prompt, params, correlation_id
    ) values (
      v_generation_id, v_batch_id, p_provider, p_model, btrim(p_prompt),
      p_config || jsonb_build_object('index', generation_index), p_correlation_id
    );

    insert into private.quota_ledger (
      user_id, batch_id, generation_id, entry_type, amount, business_key
    ) values (
      p_user_id, v_batch_id, v_generation_id, 'reserve', 1, 'reserve:' || v_generation_id::text
    );

    perform pgmq.send(
      'image_generation',
      jsonb_build_object(
        'version', 1,
        'jobId', gen_random_uuid(),
        'generationId', v_generation_id,
        'idempotencyKey', p_idempotency_key || ':' || v_generation_id::text,
        'correlationId', p_correlation_id
      )
    );
  end loop;

  update public.sessions set updated_at = timezone('utc', now()) where id = v_session_id;

  return jsonb_build_object(
    'batchId', v_batch_id,
    'deduplicated', false,
    'sessionId', v_session_id,
    'status', 'pending'
  );
end;
$$;

create or replace function private.commerce_validate_plan(p_plan jsonb, p_compiled jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  slot jsonb;
  compiled_slot jsonb;
  brief jsonb;
  slot_count integer;
begin
  if (jsonb_typeof(p_plan) = 'object'
    and p_plan->>'scene' in ('product-main', 'product-set', 'detail', 'clone', 'social', 'style-reference', 'model', 'xhs-poster')
    and char_length(p_plan->>'templateId') > 0
    and jsonb_typeof(p_plan->'brief') = 'object'
    and jsonb_typeof(p_plan->'slots') = 'array'
    and jsonb_typeof(p_compiled) = 'array') is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_commerce_plan';
  end if;
  brief := p_plan->'brief';
  if (jsonb_typeof(brief->'name') = 'string' and char_length(brief->>'name') <= 160
    and jsonb_typeof(brief->'facts') = 'string' and char_length(brief->>'facts') <= 4000
    and jsonb_typeof(brief->'sellingPoints') = 'string' and char_length(brief->>'sellingPoints') <= 2000
    and jsonb_typeof(brief->'placement') = 'string' and char_length(brief->>'placement') <= 120
    and brief->>'platform' in ('taobao', 'tmall', 'jd', 'pinduoduo', 'douyin', 'xiaohongshu', 'amazon', 'shopee', 'tiktok', 'shopify')
    and (not (brief ? 'region') or brief->>'region' in ('cn', 'us', 'eu', 'jp', 'kr', 'sea', 'other'))
    and (not (brief ? 'language') or brief->>'language' in ('zh-CN', 'en', 'ja', 'ko', 'es', 'de', 'fr', 'none'))
    and (not (brief ? 'cloneMode') or brief->>'cloneMode' in ('style', 'faithful'))
    and jsonb_typeof(brief->'productReferenceIds') = 'array'
    and jsonb_typeof(brief->'styleReferenceIds') = 'array') is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_commerce_brief';
  end if;
  if (not (brief ? 'contentMode') or brief->>'contentMode' in ('product', 'content')) is distinct from true
    or (coalesce(brief->>'contentMode', 'product') = 'content' and p_plan->>'scene' <> 'xhs-poster')
    or (p_plan->>'scene' = 'xhs-poster' and brief->>'platform' <> 'xiaohongshu') then
    raise exception using errcode = '22023', message = 'invalid_commerce_brief';
  end if;
  if brief->>'contentMode' = 'content' and (brief->>'name' ~ '^[[:space:]]*$'
    or brief->>'facts' ~ '^[[:space:]]*$' or jsonb_array_length(brief->'productReferenceIds') <> 0) then
    raise exception using errcode = '22023', message = 'commerce_brief_incomplete';
  end if;
  if jsonb_array_length(brief->'productReferenceIds') > 6 or jsonb_array_length(brief->'styleReferenceIds') > (case when p_plan->>'scene' = 'clone' then 20 else 8 end) then
    raise exception using errcode = '22023', message = 'invalid_references';
  end if;
  perform value::uuid from jsonb_array_elements_text((brief->'productReferenceIds') || (brief->'styleReferenceIds'));
  slot_count := jsonb_array_length(p_plan->'slots');
  if slot_count not between 1 and (
    case when p_plan->>'scene' = 'product-main' then 4
      when p_plan->>'scene' = 'detail' then case when exists(select 1 from jsonb_array_elements(p_plan->'slots') s where s->>'outputSpec' in ('desktop', 'mobile')) then 32 else 16 end
      when p_plan->>'scene' in ('product-set', 'clone') then 20
      else 8 end
  )
    or jsonb_array_length(p_compiled) <> slot_count
    or (select count(distinct (s->>'id')::uuid) from jsonb_array_elements(p_plan->'slots') s) <> slot_count
    or (select count(distinct (s->>'slotId')::uuid) from jsonb_array_elements(p_compiled) s) <> slot_count then
    raise exception using errcode = '22023', message = 'invalid_commerce_slots';
  end if;
  for slot in select value from jsonb_array_elements(p_plan->'slots') loop
    if (jsonb_typeof(slot) = 'object' and char_length(slot->>'role') between 1 and 80
      and jsonb_typeof(slot->'instruction') = 'string' and char_length(slot->>'instruction') <= 2000
      and jsonb_typeof(slot->'exactText') = 'string' and char_length(slot->>'exactText') <= 1000
      and jsonb_typeof(slot->'referenceIds') = 'array'
      and (not (slot ? 'category') or slot->>'category' in ('white', 'selling', 'scene', 'other'))
      and (not (slot ? 'module') or slot->>'module' in ('品牌首屏', '核心卖点', '产品展示', '使用场景', '材质细节', '功能介绍', '规格参数', '尺寸说明', '结构拆解', '使用步骤', '适用人群', '对比展示', '包装内容', '品牌故事', '常见问题', '购买提示'))
      and ((not (slot ? 'outputSpec') and not (slot ? 'targetWidth') and not (slot ? 'targetHeight'))
        or (p_plan->>'scene' = 'detail' and (
          (slot->>'outputSpec' = 'standard' and (slot->>'targetWidth')::integer = 970 and (slot->>'targetHeight')::integer = 600)
          or (slot->>'outputSpec' = 'desktop' and (slot->>'targetWidth')::integer = 1464 and (slot->>'targetHeight')::integer = 600)
          or (slot->>'outputSpec' = 'mobile' and (slot->>'targetWidth')::integer = 600 and (slot->>'targetHeight')::integer = 450))))
      and slot->>'aspectRatio' in ('1:1', '3:4', '4:3', '9:16', '16:9')
      and slot->>'provider' = 'openai'
      and slot->>'model' in ('gpt-image-2.6-flare', 'gpt-image-2.6-sunburst')
      and slot->>'resolution' = '1K') is distinct from true then
      raise exception using errcode = '22023', message = 'invalid_commerce_slot';
    end if;
    if jsonb_array_length(slot->'referenceIds') > 10 then
      raise exception using errcode = '22023', message = 'invalid_references';
    end if;
    perform value::uuid from jsonb_array_elements_text(slot->'referenceIds');
    select c into compiled_slot from jsonb_array_elements(p_compiled) c where (c->>'slotId')::uuid = (slot->>'id')::uuid;
    if (jsonb_typeof(compiled_slot) = 'object'
      and char_length(btrim(compiled_slot->>'prompt')) between 1 and 8000
      and char_length(btrim(compiled_slot->>'hash')) between 1 and 128
      and char_length(compiled_slot->>'templateVersion') > 0
      and char_length(compiled_slot->>'compilerVersion') > 0
      and compiled_slot->>'provider' = slot->>'provider'
      and compiled_slot->>'model' = slot->>'model'
      and (compiled_slot->'config') - 'registryVersion' - 'targetWidth' - 'targetHeight' = jsonb_build_object(
        'aspectRatio', slot->>'aspectRatio', 'resolution', slot->>'resolution', 'count', 1, 'referenceIds', slot->'referenceIds')
      and coalesce((compiled_slot #>> '{config,targetWidth}')::integer, 0) = coalesce((slot->>'targetWidth')::integer, 0)
      and coalesce((compiled_slot #>> '{config,targetHeight}')::integer, 0) = coalesce((slot->>'targetHeight')::integer, 0)) is distinct from true then
      raise exception using errcode = '22023', message = 'invalid_commerce_compiled';
    end if;
  end loop;
end;
$$;

create or replace function private.commerce_package_price(cfg jsonb, sel jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
  r integer;
  costs jsonb := cfg->'costs';
  sale jsonb := cfg->'sale';
  a numeric;
  p numeric;
  i numeric;
  c numeric;
  total bigint;
  stages jsonb;
  idx integer;
  key text;
  spec text;
  unit_minor bigint;
  price jsonb;
  fixed_total numeric := 0;
begin
  if (costs->>'visionMaxInputTokens')::integer > 32000 or (costs->>'plannerMaxInputTokens')::integer > 32000 then
    raise exception 'price_tier_unverified';
  end if;
  if cfg is null or sale->>'settlement' not in ('fixed', 'actual_capped', 'fixed_images') or sale->>'refund' is distinct from 'successful_images' then
    raise exception 'package_configuration_missing';
  end if;
  if jsonb_typeof(sel->'modules') is distinct from 'array' or jsonb_array_length(sel->'modules') not between 1 and 16
    or jsonb_typeof(sel->'advanced') is distinct from 'boolean'
    or (select count(distinct x) from jsonb_array_elements_text(sel->'modules') x) <> jsonb_array_length(sel->'modules')
    or exists(select 1 from jsonb_array_elements_text(sel->'modules') x where x not in ('品牌首屏', '核心卖点', '产品展示', '使用场景', '材质细节', '功能介绍', '规格参数', '尺寸说明', '结构拆解', '使用步骤', '适用人群', '对比展示', '包装内容', '品牌故事', '常见问题', '购买提示')) then
    raise exception 'invalid_package_selection';
  end if;
  r := (sel->>'referenceCount')::integer;
  if r is null or r not between 1 and 10 then raise exception 'invalid_references'; end if;
  n := jsonb_array_length(sel->'modules') * case when (sel->>'advanced')::boolean then 2 else 1 end;
  foreach key in array array['imageOutputNano', 'extraReferenceNano', 'visionInputPerMillionNano', 'visionOutputPerMillionNano', 'plannerInputPerMillionNano', 'plannerOutputPerMillionNano'] loop
    if coalesce(costs->>key, '') !~ '^(0|[1-9][0-9]{0,18})$' then raise exception 'invalid_package_cost'; end if;
  end loop;
  foreach key in array array['visionCachedInputPerMillionNano', 'visionCacheWritePerMillionNano', 'plannerCachedInputPerMillionNano', 'plannerCacheWritePerMillionNano'] loop
    if (costs ? key) and coalesce(costs->>key, '') !~ '^(0|[1-9][0-9]{0,18})$' then raise exception 'invalid_package_cost'; end if;
  end loop;
  foreach key in array array['visionMaxInputTokens', 'visionMaxOutputTokens', 'plannerMaxInputTokens', 'plannerMaxOutputTokens'] loop
    if coalesce(costs->>key, '') !~ '^[1-9][0-9]{0,5}$' or (costs->>key)::integer > 256000 then raise exception 'invalid_package_cost'; end if;
  end loop;
  if coalesce(sale->>'markupBps', '') !~ '^[0-9]{1,7}$' or (sale->>'markupBps')::integer > 1000000
    or coalesce(sale->>'minimumMinor', '') !~ '^[0-9]{1,9}$' or (sale->>'minimumMinor')::integer not between 50 and 100000000
    or coalesce(sale->>'quoteSeconds', '') !~ '^[0-9]{1,4}$' or (sale->>'quoteSeconds')::integer not between 60 and 3600 then
    raise exception 'invalid_package_sale';
  end if;
  a := ceil(((costs->>'visionMaxInputTokens')::numeric * greatest((costs->>'visionInputPerMillionNano')::numeric, coalesce((costs->>'visionCacheWritePerMillionNano')::numeric, 0)) + (costs->>'visionMaxOutputTokens')::numeric * (costs->>'visionOutputPerMillionNano')::numeric) / 1000000);
  p := ceil(((costs->>'plannerMaxInputTokens')::numeric * greatest((costs->>'plannerInputPerMillionNano')::numeric, coalesce((costs->>'plannerCacheWritePerMillionNano')::numeric, 0)) + (costs->>'plannerMaxOutputTokens')::numeric * (costs->>'plannerOutputPerMillionNano')::numeric) / 1000000);
  i := greatest((costs->>'imageOutputNano')::numeric, coalesce((costs->>'imageOutputLowNano')::numeric, 0)) + (r - 1) * (costs->>'extraReferenceNano')::numeric;
  c := a + p + n * i;
  if ceil(c * (10000 + (sale->>'markupBps')::numeric) / 100000000000) > 9007199254740991 then
    raise exception 'package_amount_out_of_range';
  end if;
  total := greatest((sale->>'minimumMinor')::bigint, ceil(c * (10000 + (sale->>'markupBps')::numeric) / 100000000000)::bigint);

  if sale->>'settlement' = 'fixed_images' then
    if costs->>'imageResolution' is distinct from '1K'
      or costs->>'imageModel' not in ('gpt-image-2.6-flare', 'gpt-image-2.6-sunburst')
      or sale->>'minimumPolicy' is distinct from 'whole_order'
      or length(coalesce(sale->>'priceEvidence', '')) not between 10 and 2000
      or jsonb_typeof(sale->'imagePrices') is distinct from 'array'
      or jsonb_array_length(sale->'imagePrices') not between 1 and 96 then
      raise exception 'package_image_price_unpublished';
    end if;
    if exists(select 1 from jsonb_array_elements(sale->'imagePrices') price_row where coalesce(price_row->>'estimatedUnitCostNano', '') !~ '^[1-9][0-9]{0,18}$' or price_row->>'spec' not in ('standard', 'desktop', 'mobile') or price_row->>'resolution' not in ('1K', '2K', '4K') or coalesce(length(price_row->>'model'), 0) not between 1 and 100)
      or (select count(*) from jsonb_array_elements(sale->'imagePrices')) <> (select count(distinct (price_row->>'model', price_row->>'resolution', price_row->>'spec')) from jsonb_array_elements(sale->'imagePrices') price_row) then
      raise exception 'invalid_package_image_price';
    end if;
  end if;

  stages := jsonb_build_array(
    jsonb_build_object('key', 'analysis', 'kind', 'analysis', 'costNano', a::text, 'amountMinor', 0),
    jsonb_build_object('key', 'planning', 'kind', 'planning', 'costNano', p::text, 'amountMinor', 0)
  );
  for idx in 0..n - 1 loop
    if sale->>'settlement' = 'fixed_images' then
      spec := case when not (sel->>'advanced')::boolean then 'standard' when idx < jsonb_array_length(sel->'modules') then 'desktop' else 'mobile' end;
      select price_row into price from jsonb_array_elements(sale->'imagePrices') price_row
      where price_row->>'model' = costs->>'imageModel' and price_row->>'resolution' = costs->>'imageResolution' and price_row->>'spec' = spec;
      if price is null then raise exception 'package_image_price_unpublished'; end if;
      unit_minor := ceil((price->>'estimatedUnitCostNano')::numeric * (10000 + (sale->>'markupBps')::numeric) / 100000000000)::bigint;
      fixed_total := fixed_total + unit_minor;
    else
      unit_minor := total / n + case when idx < total % n then 1 else 0 end;
    end if;
    stages := stages || jsonb_build_array(jsonb_build_object('key', 'image:' || idx, 'kind', 'image', 'costNano', i::text, 'amountMinor', unit_minor));
  end loop;
  if sale->>'settlement' = 'fixed_images' then
    if fixed_total > 9007199254740991 then raise exception 'package_amount_out_of_range'; end if;
    total := greatest((sale->>'minimumMinor')::bigint, fixed_total::bigint);
  end if;
  return cfg || jsonb_build_object('selection', sel, 'outputCount', n, 'estimatedCostNano', c::text, 'totalMinor', total, 'stages', stages);
end;
$$;

create or replace function private.commerce_package_actual_amount(st jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  q jsonb := st->'quote';
  c jsonb := q->'costs';
  sale jsonb := q->'sale';
  total bigint := (q->>'totalMinor')::bigint;
  capture bigint;
  shared numeric := 0;
  image_cost numeric := 0;
  receipt jsonb;
  meter jsonb;
  item jsonb;
  key text;
  prefix text;
  input_n integer;
  output_n integer;
  cached_n integer;
  write_n integer;
  max_input integer;
  max_output integer;
  input_rate numeric;
  cached_rate numeric;
  write_rate numeric;
  output_rate numeric;
  rate numeric;
  successes integer := 0;
  images integer := 0;
  reason text;
begin
  if exists(select 1 from jsonb_array_elements(st->'stages') j where j->>'kind' = 'image' and j->>'status' not in ('succeeded', 'failed', 'skipped')) then
    reason := 'image_result_pending';
  else
    select count(*) filter (where j->>'status' = 'succeeded'), count(*) into successes, images
    from jsonb_array_elements(st->'stages') j where j->>'kind' = 'image';
    if successes = 0 then return jsonb_build_object('captureMinor', 0, 'releaseMinor', total, 'pendingMinor', 0); end if;
    if sale->>'settlement' = 'fixed_images' then
      select sum((j->>'amountMinor')::bigint) into capture
      from jsonb_array_elements(st->'stages') j where j->>'kind' = 'image' and j->>'status' = 'succeeded';
      capture := greatest((sale->>'minimumMinor')::bigint, capture);
      if capture > total then
        return jsonb_build_object('captureMinor', 0, 'releaseMinor', 0, 'pendingMinor', total, 'reviewReason', 'invalid_package_settlement');
      end if;
      return jsonb_build_object('captureMinor', capture, 'releaseMinor', total - capture, 'pendingMinor', 0);
    end if;
    if sale->>'settlement' = 'fixed' then
      select sum((j->>'amountMinor')::bigint) into capture
      from jsonb_array_elements(st->'stages') j where j->>'kind' = 'image' and j->>'status' = 'succeeded';
      return jsonb_build_object('captureMinor', capture, 'releaseMinor', total - capture, 'pendingMinor', 0);
    end if;
    if sale->>'settlement' is distinct from 'actual_capped'
      or sale->>'sharedCostPolicy' is distinct from 'include_once_if_any_success'
      or sale->>'minimumPolicy' is distinct from 'whole_order'
      or coalesce(c->>'imagePixelThreshold', '') !~ '^[1-9][0-9]{0,8}$' then
      reason := 'settlement_policy_missing';
    end if;
    if reason is null and ((c->>'visionMaxInputTokens')::integer > 32000 or (c->>'plannerMaxInputTokens')::integer > 32000) then
      reason := 'price_tier_unverified';
    end if;
    if reason is null then
      foreach key in array array['analysis', 'planning'] loop
        prefix := case when key = 'analysis' then 'vision' else 'planner' end;
        select j->'result' into receipt from jsonb_array_elements(st->'stages') j where j->>'key' = key and j->>'status' = 'succeeded';
        if receipt is null or coalesce(length(receipt->>'providerRequestId'), 0) not between 1 and 200
          or receipt->>'model' is distinct from c->>(prefix || 'Model')
          or not exists(select 1 from jsonb_array_elements_text(c->(prefix || 'ResponseModels')) x where x = receipt->>'resolvedModel')
          or coalesce(receipt #>> '{usage,inputTokens}', '') !~ '^[0-9]{1,6}$'
          or coalesce(receipt #>> '{usage,outputTokens}', '') !~ '^[0-9]{1,6}$' then
          reason := 'usage_unverified'; exit;
        end if;
        input_n := (receipt #>> '{usage,inputTokens}')::integer;
        output_n := (receipt #>> '{usage,outputTokens}')::integer;
        max_input := (c->>(prefix || 'MaxInputTokens'))::integer;
        max_output := (c->>(prefix || 'MaxOutputTokens'))::integer;
        if input_n > max_input or output_n > max_output then reason := 'usage_budget_exceeded'; exit; end if;
        input_rate := (c->>(prefix || 'InputPerMillionNano'))::numeric;
        output_rate := (c->>(prefix || 'OutputPerMillionNano'))::numeric;
        if (c ? (prefix || 'CachedInputPerMillionNano')) and (c ? (prefix || 'CacheWritePerMillionNano')) then
          if coalesce(receipt #>> '{usage,cachedInputTokens}', '') !~ '^[0-9]{1,6}$'
            or coalesce(receipt #>> '{usage,cacheWriteTokens}', '') !~ '^[0-9]{1,6}$' then
            reason := 'cache_usage_unverified'; exit;
          end if;
          cached_n := (receipt #>> '{usage,cachedInputTokens}')::integer;
          write_n := (receipt #>> '{usage,cacheWriteTokens}')::integer;
          if cached_n + write_n > input_n then reason := 'cache_usage_unverified'; exit; end if;
          cached_rate := (c->>(prefix || 'CachedInputPerMillionNano'))::numeric;
          write_rate := (c->>(prefix || 'CacheWritePerMillionNano'))::numeric;
          shared := shared + ceil(((input_n - cached_n - write_n) * input_rate + cached_n * cached_rate + write_n * write_rate + output_n * output_rate) / 1000000);
        else
          if receipt #>> '{usage,cachedInputTokens}' is distinct from '0' then reason := 'cache_usage_unverified'; exit; end if;
          shared := shared + ceil((input_n * input_rate + output_n * output_rate) / 1000000);
        end if;
      end loop;
    end if;
    if reason is null then
      for item in select value from jsonb_array_elements(st->'stages') where value->>'kind' = 'image' and value->>'status' = 'succeeded' loop
        meter := item->'metering';
        if meter->>'source' is distinct from 'provider_response' or meter->>'model' is distinct from c->>'imageModel'
          or meter->>'generatedImages' is distinct from '1' or coalesce(length(meter->>'providerRequestId'), 0) not between 1 and 200
          or not exists(select 1 from jsonb_array_elements_text(c->'imageResponseModels') x where x = meter->>'resolvedModel')
          or coalesce(meter->>'inputReferences', '') !~ '^[0-9]{1,2}$'
          or coalesce(meter->>'outputWidth', '') !~ '^[1-9][0-9]{0,3}$'
          or coalesce(meter->>'outputHeight', '') !~ '^[1-9][0-9]{0,3}$' then
          reason := 'usage_unverified'; exit;
        end if;
        if (meter->>'inputReferences')::integer > (q #>> '{selection,referenceCount}')::integer
          or (meter->>'outputWidth')::integer > 8192 or (meter->>'outputHeight')::integer > 8192 then
          reason := 'usage_unverified'; exit;
        end if;
        rate := (c->>(case when (meter->>'outputWidth')::numeric * (meter->>'outputHeight')::numeric <= (c->>'imagePixelThreshold')::numeric then 'imageOutputLowNano' else 'imageOutputNano' end))::numeric;
        if rate is null then reason := 'usage_price_unavailable'; exit; end if;
        image_cost := image_cost + rate + greatest(0, (meter->>'inputReferences')::integer - 1) * (c->>'extraReferenceNano')::numeric;
      end loop;
    end if;
    if reason is null then
      capture := greatest((sale->>'minimumMinor')::bigint, ceil((shared + image_cost) * (10000 + (sale->>'markupBps')::numeric) / 100000000000)::bigint);
      if capture > total then reason := 'cost_exceeds_authorized_cap';
      else return jsonb_build_object('captureMinor', capture, 'releaseMinor', total - capture, 'pendingMinor', 0); end if;
    end if;
  end if;
  return jsonb_build_object('captureMinor', 0, 'releaseMinor', 0, 'pendingMinor', total, 'reviewReason', reason);
end;
$$;

create or replace function private.commerce_package_text_ready(st jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c jsonb := st #> '{quote,costs}';
  receipt jsonb;
  key text;
  prefix text;
  input_n integer;
  output_n integer;
  cached_n integer;
  write_n integer;
begin
  if st #>> '{quote,sale,settlement}' = 'fixed_images' then
    return (select count(*) = 2 from jsonb_array_elements(st->'stages') j where j->>'key' in ('analysis', 'planning') and j->>'status' = 'succeeded' and jsonb_typeof(j->'result') = 'object');
  end if;
  if (c->>'visionMaxInputTokens')::integer > 32000 or (c->>'plannerMaxInputTokens')::integer > 32000 then return false; end if;
  foreach key in array array['analysis', 'planning'] loop
    prefix := case when key = 'analysis' then 'vision' else 'planner' end;
    select j->'result' into receipt from jsonb_array_elements(st->'stages') j where j->>'key' = key and j->>'status' = 'succeeded';
    if receipt is null or coalesce(length(receipt->>'providerRequestId'), 0) not between 1 and 200
      or receipt->>'model' is distinct from c->>(prefix || 'Model')
      or not exists(select 1 from jsonb_array_elements_text(c->(prefix || 'ResponseModels')) x where x = receipt->>'resolvedModel')
      or coalesce(receipt #>> '{usage,inputTokens}', '') !~ '^[0-9]{1,6}$'
      or coalesce(receipt #>> '{usage,outputTokens}', '') !~ '^[0-9]{1,6}$' then
      return false;
    end if;
    input_n := (receipt #>> '{usage,inputTokens}')::integer;
    output_n := (receipt #>> '{usage,outputTokens}')::integer;
    if input_n > (c->>(prefix || 'MaxInputTokens'))::integer or output_n > (c->>(prefix || 'MaxOutputTokens'))::integer then return false; end if;
    if (c ? (prefix || 'CachedInputPerMillionNano')) and (c ? (prefix || 'CacheWritePerMillionNano')) then
      if coalesce(receipt #>> '{usage,cachedInputTokens}', '') !~ '^[0-9]{1,6}$'
        or coalesce(receipt #>> '{usage,cacheWriteTokens}', '') !~ '^[0-9]{1,6}$' then
        return false;
      end if;
      cached_n := (receipt #>> '{usage,cachedInputTokens}')::integer;
      write_n := (receipt #>> '{usage,cacheWriteTokens}')::integer;
      if cached_n + write_n > input_n then return false; end if;
    else
      if receipt #>> '{usage,cachedInputTokens}' is distinct from '0' then return false; end if;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function public.commerce_package_dispatch(p_user_id uuid, p_action text, p_input jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  cfg jsonb;
  q private.commerce_package_quotes%rowtype;
  o private.commerce_package_orders%rowtype;
  req uuid;
  h text;
  oid uuid;
  opid uuid;
  v_state jsonb;
  s jsonb;
  stages jsonb;
  amount bigint;
  sid uuid;
  sel jsonb;
  refs jsonb;
  task public.commerce_tasks%rowtype;
  plan jsonb;
  slot jsonb;
  result jsonb;
  submit_body jsonb;
  idx integer := 0;
  module_name text;
  spec text;
  expected_refs jsonb;
begin
  perform 1 from public.account_profiles a join auth.users u on u.id = a.user_id
  where u.id = p_user_id and a.status = 'active' and u.is_anonymous = false
    and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  for update of a;
  if not found then raise exception 'unauthorized'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', x.id) order by x.created_at, x.id) from (select id, created_at from private.commerce_package_orders where user_id = p_user_id and not settled order by created_at, id limit 100) x), '[]'::jsonb);
  end if;
  if p_action = 'config' then return private.commerce_package_config(); end if;
  if p_action = 'recover_quote' then
    select * into o from private.commerce_package_orders where user_id = p_user_id and quote_id = (p_input->>'quoteId')::uuid;
    if not found then raise exception 'package_not_found'; end if;
    return private.commerce_package_projection(o.id);
  end if;
  if p_action = 'quote' then
    cfg := private.commerce_package_config();
    if cfg is null then raise exception 'package_configuration_missing'; end if;
    req := (p_input->>'requestId')::uuid;
    h := md5(p_input::text);
    if req is null then raise exception 'credit_request_id_required'; end if;
    select * into q from private.commerce_package_quotes where user_id = p_user_id and request_id = req;
    if found then if q.request_hash <> h then raise exception 'idempotency_conflict'; end if; return to_jsonb(q); end if;
    sid := (p_input->>'sessionId')::uuid;
    perform 1 from public.sessions where id = sid and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
    refs := p_input->'references';
    sel := p_input->'selection';
    if jsonb_typeof(refs) is distinct from 'array' or jsonb_array_length(refs) not between 1 and 10
      or jsonb_array_length(refs) <> (sel->>'referenceCount')::integer
      or (select count(distinct r->>'id') from jsonb_array_elements(refs) r) <> jsonb_array_length(refs)
      or not exists(select 1 from jsonb_array_elements(refs) r where r->>'role' = 'product')
      or exists(select 1 from jsonb_array_elements(refs) r where r->>'role' not in ('product', 'style')) then
      raise exception 'invalid_references';
    end if;
    if exists(select 1 from jsonb_array_elements(refs) r where not exists(select 1 from public.reference_uploads u where u.id = (r->>'id')::uuid and u.user_id = p_user_id and u.session_id = sid and u.status = 'active' and u.write_state = 'ready' and u.upload_expires_at > clock_timestamp())) then
      raise exception 'reference_expired_or_forbidden';
    end if;
    v_state := private.commerce_package_price(cfg, sel);
    insert into private.commerce_package_quotes (user_id, session_id, request_id, request_hash, snapshot, reference_binding, expires_at)
    values (p_user_id, sid, req, h, v_state, refs, clock_timestamp() + make_interval(secs => (cfg #>> '{sale,quoteSeconds}')::integer))
    returning * into q;
    return to_jsonb(q);
  end if;
  if p_action = 'accept' then
    req := (p_input->>'requestId')::uuid;
    select * into o from private.commerce_package_orders where user_id = p_user_id and request_id = req;
    if found then if o.quote_id <> (p_input->>'quoteId')::uuid then raise exception 'idempotency_conflict'; end if; return private.commerce_package_projection(o.id); end if;
    select * into q from private.commerce_package_quotes where id = (p_input->>'quoteId')::uuid and user_id = p_user_id;
    if not found then raise exception 'package_not_found'; end if;
    select * into o from private.commerce_package_orders where quote_id = q.id;
    if found then return private.commerce_package_projection(o.id); end if;
    if private.commerce_package_config() is null or q.expires_at <= clock_timestamp() then raise exception 'package_quote_expired'; end if;
    if p_input->>'totalMinor' is distinct from q.snapshot->>'totalMinor' then raise exception 'credit_price_changed'; end if;
    perform 1 from public.sessions where id = q.session_id and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
    if not coalesce((select enabled from private.credit_settings where singleton), false) then raise exception 'credits_disabled'; end if;
    perform private.credit_wallet(p_user_id);
    amount := (q.snapshot->>'totalMinor')::bigint;
    update private.credit_wallets set available_minor = available_minor - amount, frozen_minor = frozen_minor + amount
    where user_id = p_user_id and available_minor >= amount;
    if not found then raise exception 'insufficient_credits'; end if;
    oid := gen_random_uuid();
    opid := gen_random_uuid();
    insert into private.credit_operations (id, user_id, business_key, request_hash, operation, model, version, amount_minor, session_id)
    values (opid, p_user_id, 'package:' || oid, md5(q.snapshot::text), 'commerce_package', 'A+整套详情图', (select version from private.credit_settings where singleton), amount, q.session_id);
    insert into private.credit_ledger (user_id, operation_id, kind, amount_minor, business_key, reason)
    values (p_user_id, opid, 'reserve', amount, 'package:reserve:' || oid, '整套报价冻结，分析与策划包含其中');
    select jsonb_agg(s || '{"status":"pending"}'::jsonb order by pos) into stages
    from jsonb_array_elements(q.snapshot->'stages') with ordinality x(s, pos);
    v_state := jsonb_build_object('id', oid, 'userId', p_user_id, 'sessionId', q.session_id, 'quote', q.snapshot, 'referenceSignature', md5(q.reference_binding::text), 'status', 'active', 'stages', stages);
    insert into private.commerce_package_orders (id, user_id, session_id, quote_id, request_id, operation_id, state)
    values (oid, p_user_id, q.session_id, q.id, req, opid, v_state);
    insert into private.commerce_package_events (order_id, revision, kind, data)
    values (oid, 1, 'accepted', jsonb_build_object('quoteId', q.id, 'amountMinor', amount));
    return private.commerce_package_projection(oid);
  end if;

  oid := (p_input->>'orderId')::uuid;
  select * into o from private.commerce_package_orders where id = oid and user_id = p_user_id;
  if not found then raise exception 'package_not_found'; end if;
  if p_action not in ('get', 'cancel') then
    perform 1 from public.sessions where id = o.session_id and user_id = p_user_id and status = 'active' for update;
    if not found then raise exception 'session_not_found'; end if;
  end if;
  select * into o from private.commerce_package_orders where id = oid for update;
  if p_action = 'get' then perform private.commerce_package_refresh(oid); return private.commerce_package_projection(oid); end if;
  if p_action = 'save' then
    v_state := p_input->'state';
    if (p_input->>'expectedRevision')::bigint is distinct from o.revision then raise exception 'revision_conflict'; end if;
    if o.settled then raise exception 'package_order_closed'; end if;
    if (v_state - 'stages' - 'review' - 'status') is distinct from (o.state - 'stages' - 'review' - 'status') or jsonb_array_length(v_state->'stages') <> jsonb_array_length(o.state->'stages') then raise exception 'package_snapshot_changed'; end if;
    if o.state ? 'review' and v_state->'review' is distinct from o.state->'review' then raise exception 'facts_already_confirmed'; end if;
    if v_state->>'status' not in ('active', 'needs_review', 'failed') then raise exception 'invalid_package_state'; end if;
    for s in select value from jsonb_array_elements(o.state->'stages') loop
      slot := v_state->'stages'->idx; idx := idx + 1;
      if (s - 'status' - 'claimId' - 'result' - 'failure') is distinct from (slot - 'status' - 'claimId' - 'result' - 'failure')
        or (s->>'kind' = 'image' and slot is distinct from s and not (s->>'status' = 'pending' and slot->>'status' = 'skipped' and not exists(select 1 from private.commerce_package_generations where order_id = oid))) then
        raise exception 'package_stage_changed';
      end if;
      if s->>'status' in ('succeeded', 'failed', 'skipped') and slot is distinct from s then raise exception 'terminal_result_conflict'; end if;
      if s ? 'claimId' and slot->>'claimId' is distinct from s->>'claimId' then raise exception 'stage_already_claimed'; end if;
    end loop;
    update private.commerce_package_orders set state = v_state, revision = revision + 1, updated_at = now() where id = oid returning * into o;
    insert into private.commerce_package_events (order_id, revision, kind, data) values (oid, o.revision, 'state', jsonb_build_object('status', v_state->>'status', 'stages', v_state->'stages'));
    perform private.commerce_package_finish(oid);
    return private.commerce_package_projection(oid);
  elsif p_action = 'cancel' then
    if o.settled then return private.commerce_package_projection(oid); end if;
    if exists(select 1 from private.commerce_package_generations where order_id = oid) then
      perform private.commerce_package_refresh(oid);
      select * into o from private.commerce_package_orders where id = oid;
      if not o.settled then raise exception 'image_result_pending'; end if;
      return private.commerce_package_projection(oid);
    end if;
    select jsonb_agg(case when s->>'status' in ('succeeded', 'failed') then s else s || '{"status":"skipped"}'::jsonb end order by pos) into stages
    from jsonb_array_elements(o.state->'stages') with ordinality x(s, pos);
    v_state := o.state || jsonb_build_object('status', 'cancelled', 'stages', stages);
    update private.commerce_package_orders set state = v_state, revision = revision + 1 where id = oid returning * into o;
    insert into private.commerce_package_events (order_id, revision, kind, data) values (oid, o.revision, 'cancelled', '{"beforeImageSubmission":true}');
    perform private.commerce_package_finish(oid);
    return private.commerce_package_projection(oid);
  elsif p_action = 'submit' then
    if o.state ? 'taskId' then
      if o.state->>'taskId' is distinct from p_input->>'taskId' or o.state->>'taskRevision' is distinct from p_input->>'revision' then raise exception 'idempotency_conflict'; end if;
      return private.commerce_package_projection(oid);
    end if;
    if o.settled or o.state->>'status' <> 'active' or not (o.state ? 'review') or not exists(select 1 from jsonb_array_elements(o.state->'stages') s where s->>'key' = 'planning' and s->>'status' = 'succeeded') then
      raise exception 'planning_required';
    end if;
    if not private.commerce_package_text_ready(o.state) then raise exception 'package_usage_unverified'; end if;
    select * into q from private.commerce_package_quotes where id = o.quote_id;
    select * into task from public.commerce_tasks where id = (p_input->>'taskId')::uuid and user_id = p_user_id and session_id = o.session_id;
    if not found or task.revision <> (p_input->>'revision')::integer then raise exception 'revision_conflict'; end if;
    select r.plan into plan from public.commerce_revisions r where r.task_id = task.id and r.revision = task.revision;
    if plan->>'scene' <> 'detail' or plan #>> '{brief,name}' is distinct from o.state #>> '{review,name}'
      or plan #>> '{brief,facts}' is distinct from o.state #>> '{review,facts}'
      or jsonb_array_length(plan->'slots') <> (q.snapshot->>'outputCount')::integer then
      raise exception 'package_plan_changed';
    end if;
    for spec in select unnest(array['product', 'style']) loop
      select coalesce(jsonb_agg(r->>'id' order by r->>'id'), '[]') into expected_refs from jsonb_array_elements(q.reference_binding) r where r->>'role' = spec;
      select coalesce(jsonb_agg(x order by x), '[]') into refs from jsonb_array_elements_text(plan #> array['brief', case when spec = 'product' then 'productReferenceIds' else 'styleReferenceIds' end]) x;
      if refs is distinct from expected_refs then raise exception 'package_references_changed'; end if;
    end loop;
    idx := 0;
    for slot in select value from jsonb_array_elements(plan->'slots') loop
      module_name := q.snapshot #>> array['selection', 'modules', (idx % jsonb_array_length(q.snapshot #> '{selection,modules}'))::text];
      spec := case when (q.snapshot #>> '{selection,advanced}')::boolean then case when idx < jsonb_array_length(q.snapshot #> '{selection,modules}') then 'desktop' else 'mobile' end else 'standard' end;
      if slot->>'module' is distinct from module_name or slot->>'outputSpec' is distinct from spec
        or slot->>'provider' <> 'openai' or slot->>'model' is distinct from q.snapshot #>> '{costs,imageModel}'
        or slot->>'resolution' <> '1K' then
        raise exception 'package_plan_changed';
      end if;
      idx := idx + 1;
    end loop;
    update private.commerce_package_orders set state = o.state || jsonb_build_object('taskId', task.id, 'taskRevision', task.revision) where id = oid;
    perform set_config('zimage.package_order', oid::text, true);
    perform set_config('zimage.credit_version', (select version from private.credit_settings where singleton), true);
    select jsonb_agg(s->>'id' order by pos) into refs from jsonb_array_elements(plan->'slots') with ordinality x(s, pos);
    submit_body := jsonb_build_object('requestId', o.request_id, 'revision', task.revision, 'slotIds', refs, 'recreate', false, 'source', 'direct');
    result := private.commerce_dispatch(p_user_id, 'submit', task.id, submit_body, md5(oid::text || submit_body::text), '[]', gen_random_uuid());
    perform set_config('zimage.package_order', '', true);
    perform set_config('zimage.credit_version', '', true);
    update private.commerce_package_orders set revision = revision + 1, updated_at = now() where id = oid returning * into o;
    insert into private.commerce_package_events (order_id, revision, kind, data) values (oid, o.revision, 'images_submitted', jsonb_build_object('taskId', task.id));
    return private.commerce_package_projection(oid);
  end if;
  raise exception 'invalid_package_action';
end;
$$;

create or replace function private.credit_generation_admit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.generation_batches%rowtype;
  version text;
  oid uuid;
  o private.commerce_package_orders%rowtype;
  s jsonb;
  pos integer;
begin
  oid := nullif(current_setting('zimage.package_order', true), '')::uuid;
  if oid is not null then
    select * into o from private.commerce_package_orders where id = oid for update;
    select * into b from public.generation_batches where id = new.batch_id;
    if not found or o.settled or o.state->>'status' <> 'active' or o.user_id <> b.user_id or o.session_id <> b.session_id
      or new.model is distinct from o.state #>> '{quote,costs,imageModel}' or new.provider <> 'openai' then
      raise exception 'invalid_package_funding';
    end if;
    select value, ordinality::integer - 1 into s, pos
    from jsonb_array_elements(o.state->'stages') with ordinality
    where value->>'kind' = 'image' and value->>'status' = 'pending'
    order by ordinality limit 1;
    if s is null then raise exception 'package_output_limit'; end if;
    s := s || jsonb_build_object('status', 'processing', 'generationId', new.id);
    insert into private.commerce_package_generations values (oid, s->>'key', new.id);
    update private.commerce_package_orders set state = jsonb_set(state, array['stages', pos::text], s) where id = oid;
    return new;
  end if;
  if not (select enabled from private.credit_settings where singleton) then return new; end if;
  select s.version into version from private.credit_settings s where singleton for share;
  if current_setting('zimage.credit_version', true) is distinct from version then raise exception 'credit_price_changed'; end if;
  select * into b from public.generation_batches where id = new.batch_id;
  perform private.credit_reserve(
    b.user_id, 'image:' || new.id, new.id::text,
    jsonb_build_object('operation', 'image', 'provider', new.provider, 'model', new.model, 'resolution', new.params->>'resolution', 'count', 1),
    new.id
  );
  return new;
end;
$$;

-- 7. Restrict chat_usage_settings to gpt-6.1-sol (V2 only) and seed dev/test disabled tariff.
delete from private.chat_usage_settings where model <> 'gpt-6.1-sol';
alter table private.chat_usage_settings drop constraint chat_usage_settings_model_check;
alter table private.chat_usage_settings add constraint chat_usage_settings_model_check check (model in ('gpt-6.1-sol'));

create or replace function private.chat_usage_config(m text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c jsonb;
  k text;
begin
  if m is distinct from 'gpt-6.1-sol' then raise exception 'chat_tariff_unavailable'; end if;
  select v.tariff || jsonb_build_object('version', v.version) into c
  from private.chat_usage_settings s join private.chat_usage_versions v on v.version = s.version
  where s.model = m and s.enabled;
  if c is null or c->>'model' is distinct from m
    or coalesce(length(c->>'requestModel'), 0) not between 1 and 100
    or coalesce(length(c->>'evidence'), 0) not between 10 and 2000
    or jsonb_typeof(c->'responseModels') is distinct from 'array'
    or jsonb_array_length(c->'responseModels') not between 1 and 10 then
    raise exception 'chat_tariff_unavailable';
  end if;
  foreach k in array array['inputPerMillionNano', 'cachedInputPerMillionNano', 'outputPerMillionNano'] loop
    if coalesce(c->>k, '') !~ '^(0|[1-9][0-9]{0,18})$' then raise exception 'invalid_token_tariff'; end if;
  end loop;
  if (c->>'cachedInputPerMillionNano')::numeric > (c->>'inputPerMillionNano')::numeric
    or (c->>'inputPerMillionNano')::numeric + (c->>'outputPerMillionNano')::numeric <= 0 then
    raise exception 'invalid_token_tariff';
  end if;
  if coalesce(c->>'markupBps', '') !~ '^[0-9]{1,7}$' or (c->>'markupBps')::integer > 1000000
    or coalesce(c->>'maxInputTokens', '') !~ '^[0-9]{1,6}$' or (c->>'maxInputTokens')::integer not between 1024 and 256000
    or coalesce(c->>'maxOutputTokens', '') !~ '^[0-9]{1,5}$' or (c->>'maxOutputTokens')::integer not between 1 and 16000 then
    raise exception 'invalid_token_tariff';
  end if;
  if jsonb_typeof(c->'meteringVersion') is distinct from 'number'
    or c->>'meteringVersion' is distinct from '2'
    or c->>'serviceTier' is distinct from 'default'
    or c->>'cacheTtl' is distinct from '30m'
    or coalesce(c->>'cacheWritePerMillionNano', '') !~ '^(0|[1-9][0-9]{0,18})$'
    or (c->>'cacheWritePerMillionNano')::numeric < (c->>'inputPerMillionNano')::numeric then
    raise exception 'invalid_metering_profile';
  end if;
  return c;
end;
$$;

create or replace function private.chat_usage_amount(c jsonb, cap bigint, r jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  k text;
  i bigint;
  o bigint;
  cache bigint;
  w bigint := 0;
  cost numeric;
  capture bigint;
begin
  if jsonb_typeof(r) is distinct from 'object'
    or coalesce(length(r->>'providerRequestId'), 0) not between 1 and 200
    or coalesce(r->>'finishReason', '') not in ('stop', 'length', 'cancelled')
    or not exists(select 1 from jsonb_array_elements_text(c->'responseModels') x where x = r->>'resolvedModel') then
    return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_unverified');
  end if;
  foreach k in array array['inputTokens', 'outputTokens', 'cachedInputTokens', 'totalTokens'] loop
    if coalesce(r->>k, '') !~ '^(0|[1-9][0-9]{0,6})$' then
      return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_unverified');
    end if;
  end loop;
  i := (r->>'inputTokens')::bigint;
  o := (r->>'outputTokens')::bigint;
  cache := (r->>'cachedInputTokens')::bigint;
  if cache > i or i + o <> (r->>'totalTokens')::bigint then
    return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_unverified');
  end if;
  if c->>'meteringVersion' = '2' then
    if jsonb_typeof(r->'meteringVersion') is distinct from 'number'
      or r->>'meteringVersion' is distinct from '2'
      or r->>'serviceTier' is distinct from c->>'serviceTier'
      or r->>'cacheTtl' is distinct from c->>'cacheTtl'
      or coalesce(r->>'cacheWriteTokens', '') !~ '^(0|[1-9][0-9]{0,6})$' then
      return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_unverified');
    end if;
    w := (r->>'cacheWriteTokens')::bigint;
    if cache + w > i then
      return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_unverified');
    end if;
  end if;
  if i > (c->>'maxInputTokens')::integer or o > (c->>'maxOutputTokens')::integer then
    return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'usage_budget_exceeded');
  end if;
  cost := ceil(((i - cache - w) * (c->>'inputPerMillionNano')::numeric + w * coalesce((c->>'cacheWritePerMillionNano')::numeric, 0) + cache * (c->>'cachedInputPerMillionNano')::numeric + o * (c->>'outputPerMillionNano')::numeric) / 1000000);
  capture := ceil(cost * (10000 + (c->>'markupBps')::numeric) / 100000000000)::bigint;
  if capture > cap then
    return jsonb_build_object('pendingMinor', cap, 'reviewReason', 'cost_exceeds_authorized_cap');
  end if;
  return jsonb_build_object('captureMinor', capture, 'releaseMinor', cap - capture, 'pendingMinor', 0, 'costNano', cost::text);
end;
$$;

insert into private.chat_usage_versions (version, tariff)
values (
  '2026-12-10.1',
  '{
    "model": "gpt-6.1-sol",
    "requestModel": "gpt-6.1-sol",
    "responseModels": ["gpt-6.1-sol"],
    "meteringVersion": 2,
    "serviceTier": "default",
    "cacheTtl": "30m",
    "inputPerMillionNano": "14400000000",
    "cachedInputPerMillionNano": "720000000",
    "cacheWritePerMillionNano": "18000000000",
    "outputPerMillionNano": "72000000000",
    "markupBps": 10000,
    "maxInputTokens": 32000,
    "maxOutputTokens": 4000,
    "evidence": "Dev/test estimate from doc/model-activation-readiness-2026-11-06.md (USD/CNY 7.2, 100% markup); disabled by default."
  }'::jsonb
);
update private.chat_usage_settings set enabled = false, version = '2026-12-10.1' where model = 'gpt-6.1-sol';

-- 8. Seed pure OpenAI credit catalog version '2026-12-10.1' (disabled) & update credit_admin whitelist.
insert into private.credit_price_versions (version, prices)
values (
  '2026-12-10.1',
  '[
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-flare","resolution":"1K","unitMinor":70,"label":"GPT Image 2.6 Flare · 1K"},
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-sunburst","resolution":"1K","unitMinor":70,"label":"GPT Image 2.6 Sunburst · 1K"},
    {"operation":"optimize","provider":"gpt-6.1-sol","model":"gpt-6.1-sol","resolution":"","unitMinor":11,"label":"GPT-6.1 Sol 文字优化"}
  ]'::jsonb
);
update private.credit_settings set version = '2026-12-10.1' where singleton = true;

create or replace function public.credit_admin(p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  prior jsonb;
  prices jsonb;
  item jsonb;
  old_prices jsonb;
  allowed jsonb := '[
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-flare","resolution":"1K"},
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-sunburst","resolution":"1K"},
    {"operation":"optimize","provider":"gpt-6.1-sol","model":"gpt-6.1-sol","resolution":""},
    {"operation":"chat","provider":"gpt-6.1-sol","model":"gpt-6.1-sol","resolution":""}
  ]';
begin
  if p_input->>'action' is distinct from 'price' then
    return public.credit_admin_before_openai(p_input);
  end if;
  if length(btrim(coalesce(p_input->>'reason', ''))) < 3 or length(btrim(coalesce(p_input->>'actor', ''))) < 1 then
    raise exception 'credit_audit_reason_required';
  end if;
  if not coalesce((p_input->>'apply')::boolean, false) then
    return public.credit_admin_before_openai(p_input);
  end if;
  if p_input->>'requestId' is null then
    raise exception 'credit_request_id_required';
  end if;
  perform 1 from private.credit_settings where singleton = true for update;
  select input into prior from private.credit_admin_audit where request_id = (p_input->>'requestId')::uuid;
  if found then
    if prior <> p_input then raise exception 'idempotency_conflict'; end if;
    return jsonb_build_object('replayed', true);
  end if;
  if coalesce(length(p_input->>'version'), 0) not between 1 and 100 then
    raise exception 'invalid_credit_version';
  end if;
  prices := p_input->'prices';
  select v.prices into old_prices from private.credit_price_versions v join private.credit_settings s on s.version = v.version where s.singleton;
  if jsonb_typeof(prices) is distinct from 'array' then
    raise exception 'invalid_credit_prices';
  end if;
  if exists(
    select 1 from jsonb_array_elements(old_prices) p
    where not exists(select 1 from jsonb_array_elements(prices) n where n - 'unitMinor' - 'label' = p - 'unitMinor' - 'label')
  ) then
    raise exception 'invalid_credit_prices';
  end if;
  for item in select value from jsonb_array_elements(prices) loop
    if jsonb_typeof(item->'label') is distinct from 'string'
      or coalesce(length(item->>'label'), 0) not between 1 and 100
      or jsonb_typeof(item->'unitMinor') is distinct from 'number'
      or coalesce(item->>'unitMinor', '') !~ '^[0-9]{1,7}$'
      or (item->>'unitMinor')::bigint not between 1 and 1000000
      or not exists(select 1 from jsonb_array_elements(allowed) p where p - 'unitMinor' - 'label' = item - 'unitMinor' - 'label') then
      raise exception 'invalid_credit_prices';
    end if;
  end loop;
  if (select count(distinct (p - 'unitMinor' - 'label')) from jsonb_array_elements(prices) p) <> jsonb_array_length(prices) then
    raise exception 'invalid_credit_prices';
  end if;
  insert into private.credit_price_versions (version, prices) values (p_input->>'version', prices);
  update private.credit_settings set version = p_input->>'version' where singleton = true;
  insert into private.credit_admin_audit (request_id, input) values ((p_input->>'requestId')::uuid, p_input);
  return jsonb_build_object('applied', true);
end;
$$;
revoke all on function public.credit_admin(jsonb) from public, anon, authenticated;
grant execute on function public.credit_admin(jsonb) to service_role;
