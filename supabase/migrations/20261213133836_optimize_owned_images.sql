create or replace function public.openai_text_relay(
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
    -- Only private, unexpired uploads bound to this exact, already funded request.
    if p_payload->'input' ? 'imageContext' then
      sid := (p_payload #>> '{input,imageContext,sessionId}')::uuid;
      refs := p_payload #> '{input,imageContext,references}';
      if jsonb_typeof(refs) is distinct from 'array' or jsonb_array_length(refs) not between 1 and 3
        or (select count(distinct (j->>'id')::uuid) from jsonb_array_elements(refs) j) <> jsonb_array_length(refs)
        or exists(select from jsonb_array_elements(refs) j where coalesce(j->>'role','') not in ('product','style')) then
        raise exception 'reference_forbidden';
      end if;
      perform 1 from public.sessions where id = sid and user_id = p_user_id and status = 'active' for update;
      if not found then raise exception 'session_not_found'; end if;
    end if;
    if coalesce(p_payload->'references','[]'::jsonb) is distinct from refs then
      raise exception 'reference_forbidden';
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
  end if;

  if p_operation = 'planning' then refs := q.reference_binding; end if;
  if jsonb_array_length(refs) > 0 then
    if exists(
      select 1 from jsonb_array_elements(refs) j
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
    return jsonb_build_object('action', 'ready', 'model', model, 'maxOutputTokens', budget, 'references', case when p_operation = 'planning' then '[]'::jsonb else refs end);
  end if;

  insert into private.openai_stage_calls values (op.id, p_operation, claim, p_payload->>'payloadHash', 'claimed', null, now());
  return jsonb_build_object('action', 'start', 'model', model, 'maxOutputTokens', budget, 'references', case when p_operation = 'planning' then '[]'::jsonb else refs end);
end;
$$;
revoke all on function public.openai_text_relay(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.openai_text_relay(uuid, uuid, text, text, jsonb) to service_role;
