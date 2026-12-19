-- V2.1 extends the existing task/revision/credit pipeline. The old apparel
-- engine remains separate, including its cleanup and recovery routines.
create or replace function private.commerce_check_inputs(
  plan jsonb, owner_id uuid, session_id_in uuid
) returns void language plpgsql set search_path='' as $$
declare
  photos jsonb:=plan#>'{brief,productReferenceIds}';
  styles jsonb:=plan#>'{brief,styleReferenceIds}';
  sources jsonb:=photos||styles;
  a jsonb:=plan->'apparel';
  modules jsonb:=a->'modules';
  logo uuid:=(a->>'logoReferenceId')::uuid;
  bound jsonb;
begin
  if plan->>'scene'='apparel-catalog' then
    if (not plan ? 'engine'
      and jsonb_typeof(a)='object' and a->>'renderVersion'='1'
      and jsonb_array_length(photos) between 1 and 10
      and jsonb_array_length(styles)=case when logo is null then 0 else 1 end
      and (logo is null or (styles->>0)::uuid=logo)
      and jsonb_array_length(sources)<=10
      and jsonb_typeof(modules)='array' and jsonb_array_length(modules) between 1 and 5
      and jsonb_typeof(a->'sizeColumns')='array' and jsonb_typeof(a->'sizeRows')='array'
      and jsonb_array_length(a->'sizeColumns')<=12 and jsonb_array_length(a->'sizeRows')<=40
      and jsonb_array_length(modules)=(select count(distinct m->>'id') from jsonb_array_elements(modules) m)
      and not exists (select from jsonb_array_elements(modules) m where (
        (m->>'id'='size' and m->>'kind'='rendered' and not m ? 'slotId') or
        (m->>'id' in ('hero','angles','fabric','outfit') and m->>'kind'='ai' and m ? 'slotId')
      ) is distinct from true)) is distinct from true then
      raise exception 'invalid_apparel_modules';
    end if;
    if modules @> '[{"id":"size"}]' and coalesce(btrim(a->>'fabric'),'')='' and not exists (
      select from jsonb_array_elements(a->'sizeRows') row_data, jsonb_array_elements(a->'sizeColumns') col
      where nullif(btrim(row_data->>(col->>'key')),'') is not null
    ) then raise exception 'invalid_apparel_size'; end if;
    select jsonb_agg(m->>'slotId' order by ord) into bound
      from jsonb_array_elements(modules) with ordinality x(m,ord) where m->>'kind'='ai';
    if bound is distinct from (select jsonb_agg(s->>'id' order by ord)
      from jsonb_array_elements(plan->'slots') with ordinality x(s,ord))
      or exists(select from jsonb_array_elements(plan->'slots') s
        where s->'referenceIds' is distinct from sources or s->>'aspectRatio' is distinct from plan#>>'{slots,0,aspectRatio}')
    then raise exception 'invalid_apparel_slots'; end if;
  elsif plan ? 'apparel' then raise exception 'invalid_apparel_scene';
  elsif plan->>'scene'='detail' and jsonb_array_length(sources)>10 then raise exception 'invalid_references';
  end if;

  -- The server also decodes the logo before storing the revision. Check the
  -- immutable upload metadata again under the same lock used for admission.
  if plan ? 'editor' or plan ? 'apparel' then
    perform 1 from public.reference_uploads u where u.id in
      (select value::uuid from jsonb_array_elements_text(sources)) order by u.id for share;
    if (select count(*) from public.reference_uploads u where u.id in
        (select value::uuid from jsonb_array_elements_text(sources))
        and u.user_id=owner_id and u.session_id=session_id_in and u.status='active'
        and u.write_state='ready' and u.upload_expires_at>clock_timestamp()
        and (u.id is distinct from logo or u.mime_type='image/png'))<>jsonb_array_length(sources)
    then raise exception 'reference_expired_or_forbidden'; end if;
  end if;
end;
$$;
revoke all on function private.commerce_check_inputs(jsonb,uuid,uuid) from public,anon,authenticated;

create or replace function private.commerce_review_required(g public.generations)
returns boolean language sql stable set search_path='' as $$
  select g.status<>'succeeded' and (
    coalesce(g.provider_submission_state='unknown',false)
    or coalesce(g.error_code in ('unknown','review','needs_review','provider_result_unknown','result_unknown',
      'provider_reconciliation_required','result_storage_failed','storage_error','storage_pending','result_pending_storage'),false)
    or exists(select from private.generation_work w where w.generation_id=g.id and
      (w.phase='unknown' or (g.status='failed' and w.phase in ('claimed','submitted','result','uploaded'))))
    or exists(select from private.credit_operations op where op.original_generation_id=g.id and op.status='needs_review'));
$$;
revoke all on function private.commerce_review_required(public.generations) from public,anon,authenticated;

-- Fail closed if a later migration has changed any of these guard expressions.
do $migration$
declare
  v text:=pg_get_functiondef('private.commerce_validate_plan(jsonb,jsonb)'::regprocedure);
  d text:=pg_get_functiondef('private.commerce_dispatch(uuid,text,uuid,jsonb,text,jsonb,uuid)'::regprocedure);
  before_v text:=$q$jsonb_array_length(brief->'productReferenceIds') > 6 or jsonb_array_length(brief->'styleReferenceIds') > (case when p_plan->>'scene' = 'clone' then 20 else 8 end)$q$;
  before_d text:=$q$cardinality(product_ids)>6 or cardinality(style_ids)>(case when plan->>'scene'='clone' then 20 else 8 end)$q$;
  validate text:='perform private.commerce_validate_plan(plan,p_compiled);';
  reconcile text:=$q$if p_operation <> 'create' then perform private.commerce_reconcile(p_task_id); end if;$q$;
  read_task text:='return private.commerce_task_json(p_task_id);';
begin
  if position(before_v in v)=0 or position(before_d in d)=0 or position(validate in d)=0 or
     position(reconcile in d)=0 or position(read_task in d)=0 or position($q$'model', 'xhs-poster')$q$ in v)=0
    then raise exception 'unexpected_v21_commerce_definition'; end if;
  v:=replace(v,$q$'model', 'xhs-poster')$q$,$q$'model', 'xhs-poster', 'apparel-catalog')$q$);
  v:=replace(v,before_v,$q$jsonb_array_length(brief->'productReferenceIds') > (case when p_plan->>'scene'='apparel-catalog' then 10 else 6 end)
    or jsonb_array_length(brief->'styleReferenceIds') > (case p_plan->>'scene' when 'clone' then 20
      when 'detail' then 10-jsonb_array_length(brief->'productReferenceIds') when 'apparel-catalog' then 1 else 8 end)$q$);
  d:=replace(d,before_d,$q$cardinality(product_ids)>(case when plan->>'scene'='apparel-catalog' then 10 else 6 end)
        or cardinality(style_ids)>(case plan->>'scene' when 'clone' then 20 when 'detail' then 10-cardinality(product_ids)
          when 'apparel-catalog' then least(1,10-cardinality(product_ids)) else 8 end)$q$);
  d:=replace(d,validate,validate||$q$
    perform private.commerce_check_inputs(plan,p_user_id,session_uuid);$q$);
  d:=replace(d,reconcile,reconcile||$q$
  if p_operation in ('save','archive','cancel','submit') and exists(
    select from public.commerce_run_items i join public.generations g on i.generation_id=g.id
    join public.commerce_revisions rev on rev.task_id=i.task_id and rev.revision=task.revision
    -- Legacy tasks retain their own slot-active, selection and per-child
    -- cancellation checks further down in the original function.
    where i.task_id=p_task_id and (rev.plan ? 'editor' or rev.plan ? 'apparel')
    and (private.commerce_review_required(g) or
      (p_operation in ('save','archive') and g.status in ('pending','processing')))
    and (p_operation<>'submit' or p_input->'slotIds' ? i.slot_id::text)
  ) then raise exception 'commerce_pending_result'; end if;$q$);
  d:=replace(d,read_task,$q$if p_input ? 'requestId' then
        return private.commerce_task_json(p_task_id)||jsonb_build_object('admission',jsonb_build_object(
          'requestId',p_input->>'requestId','state',case when
            exists(select from private.commerce_operation_results o where o.user_id=p_user_id
              and o.task_id=p_task_id and o.operation='submit' and o.request_id=(p_input->>'requestId')::uuid)
            or exists(select from private.credit_requests r where r.user_id=p_user_id
              and r.request_id=(p_input->>'requestId')::uuid and r.result->>'id'=p_task_id::text)
            then 'accepted' else 'unknown' end));
      end if;
      return private.commerce_task_json(p_task_id);$q$);
  execute v;
  execute d;
end;
$migration$;


create or replace function private.commerce_task_json(p_task_id uuid) returns jsonb
language sql set search_path = '' as $$
  select r.plan || coalesce((select jsonb_build_object('packageOrderId',p.id)from private.commerce_package_orders p where p.state->>'taskId'=t.id::text and p.user_id=t.user_id order by p.created_at desc limit 1),'{}'::jsonb) || jsonb_build_object(
    'id',t.id,'sessionId',t.session_id,'revision',t.revision,'createdAt',t.created_at,
    'updatedAt',t.updated_at,'archived',t.archived,
    'referenceExpiresAt',coalesce((select jsonb_object_agg(u.id::text,
       case when u.status='active' and u.write_state='ready' then u.upload_expires_at else 'epoch'::timestamptz end)
       from public.reference_uploads u where u.user_id=t.user_id and u.session_id=t.session_id
         and (r.plan#>'{brief,productReferenceIds}' ? u.id::text or r.plan#>'{brief,styleReferenceIds}' ? u.id::text)), '{}'::jsonb),
    'slotHashes',coalesce((select jsonb_object_agg(c.slot_id::text,c.compiled->>'hash')
      from private.commerce_compiled_slots c where c.task_id=t.id and c.revision=t.revision),'{}'::jsonb),
    'runs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',run.id,'revision',run.revision,'requestId',run.request_id,'createdAt',run.created_at,
      'items',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'slotId',i.slot_id,'batchId',i.batch_id,'generationId',i.generation_id,'status',g.status,
        'assetExpiresAt',g.asset_expires_at,'needsReview',checks.review,
        'canRetry',g.status='failed' and not checks.review and not t.archived and
          coalesce(g.error_code,'') not in ('user_cancelled','moderation','reference_expired','asset_expired')
          and not exists(select from private.commerce_package_orders p where p.state->>'taskId'=t.id::text and p.user_id=t.user_id)
          and exists(select from private.commerce_compiled_slots c where c.task_id=t.id and c.revision=t.revision
            and c.slot_id=i.slot_id and c.compiled->>'hash'=i.compatibility_hash
            and not exists(select from jsonb_array_elements_text(c.compiled#>'{config,referenceIds}') ref
              where not exists(select from public.reference_uploads u where u.user_id=t.user_id and u.session_id=t.session_id
                and u.id=ref.value::uuid and u.status='active' and u.write_state='ready' and u.upload_expires_at>clock_timestamp()))),
        'error',g.error_code,'expired',g.status='succeeded' and
          (g.asset_status is distinct from 'active' or coalesce(g.asset_expires_at <= clock_timestamp(),true)),
        'compatibilityHash',i.compatibility_hash,'selectionVersion',i.selection_version)) order by i.position)
        from public.commerce_run_items i join public.generations g on g.id=i.generation_id
        cross join lateral (select private.commerce_review_required(g) as review) checks
        where i.run_id=run.id),'[]'::jsonb)) order by run.created_at,run.id)
      from public.commerce_runs run where run.task_id=t.id),'[]'::jsonb),
    'selections',coalesce((select jsonb_agg(jsonb_build_object('slotId',s.slot_id,'generationId',s.generation_id,
      'compatibilityHash',s.compatibility_hash,'version',s.selection_version) order by slot.ordinality)
      from public.commerce_selections s join jsonb_array_elements(r.plan->'slots') with ordinality slot(value,ordinality)
        on (slot.value->>'id')::uuid=s.slot_id
      where s.task_id=t.id and s.generation_id is not null),'[]'::jsonb))
  from public.commerce_tasks t join public.commerce_revisions r on r.task_id=t.id and r.revision=t.revision
  where t.id=p_task_id;
$$;
