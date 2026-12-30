-- A proof is a real, one-image revision. Approval saves a new revision
-- without submitting any children. The guide is never a product or a logo.
alter function private.garment_slot_inputs(jsonb,jsonb) rename to garment_original_inputs;
create function private.garment_slot_inputs(plan jsonb, slot jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare guide text:=plan#>>'{retouch,referenceId}';
begin
  if guide is not null and plan#>>'{retouch,stage}'='accepted'
     and plan#>'{retouch,guideSlotIds}' ? (slot->>'id')
     and slot#>>'{retouch,kind}'='guide' and slot#>>'{retouch,referenceId}'=guide
     and exists(select from jsonb_array_elements(plan#>'{apparel,modules}') m
       where m->>'slotId'=slot->>'id' and m->>'id' in ('hero','angles','outfit')) then
    return (plan#>'{brief,productReferenceIds}')||jsonb_build_array(guide)||(plan#>'{brief,styleReferenceIds}');
  end if;
  return private.garment_original_inputs(plan,slot);
end $$;
revoke all on function private.garment_slot_inputs(jsonb,jsonb) from public,anon,authenticated;

-- A transfer happens only after a human decision. Do not consume a slot
-- here or promise it will still be free later. Compare the hard limits in
-- reserve_preview_usage and reference_capacity_64 before selling a proof.
-- This preflight is read-only. Promotion rechecks the actual byte count,
-- usage ledger, global limit and concurrent pending uploads under lock.
create function private.check_retouch_capacity(owner_id uuid, session_key uuid)
returns void language plpgsql stable set search_path='' as $$
declare
  paid boolean:=coalesce((select enabled from private.credit_settings where singleton),false);
  day_start timestamptz:=date_trunc('day',timezone('utc',now())) at time zone 'UTC';
  personal_count bigint;
  personal_bytes bigint;
  total_count bigint;
  total_bytes bigint;
begin
  if not coalesce((select enabled from private.runtime_flags where flag='upload_enabled'),false)
    then raise exception 'feature_disabled:upload'; end if;
  if (select count(*) from public.reference_uploads where session_id=session_key
        and (status='active' or write_state='pending')) >= 64
    then raise exception 'retouch_quota_session'; end if;

  select coalesce(sum(amount) filter(where metric='upload_count' and user_id=owner_id),0),
         coalesce(sum(amount) filter(where metric='upload_bytes' and user_id=owner_id),0),
         coalesce(sum(amount) filter(where metric='upload_count'),0),
         coalesce(sum(amount) filter(where metric='upload_bytes'),0)
    into personal_count,personal_bytes,total_count,total_bytes
    from private.preview_usage_ledger
    where metric in ('upload_count','upload_bytes') and state<>'released' and created_at>=day_start;
  if personal_count >= (case when paid then 64 else 10 end)
    or personal_bytes >= (case when paid then 640 else 50 end)*1024*1024
    or total_count >= 200 or total_bytes >= 500*1024*1024
    then raise exception 'retouch_quota_daily'; end if;
end $$;
revoke all on function private.check_retouch_capacity(uuid,uuid) from public,anon,authenticated;

-- Called after dispatch has locked the owner/session/task and reconciled
-- the selections. Recheck on both save and submit, including credit calls.
create function private.check_commerce_retouch(
  owner_id uuid, session_key uuid, tid uuid, rev integer, op text, p jsonb, payload jsonb, compiled jsonb
) returns void language plpgsql set search_path='' as $$
declare
  r jsonb:=p->'retouch';
  goal jsonb:=r->'goal';
  original_ids jsonb:=(goal#>'{brief,productReferenceIds}')||(goal#>'{brief,styleReferenceIds}');
  source_rev integer:=(r->>'revision')::integer;
  proof_id uuid:=(r->>'sampleId')::uuid;
  gen uuid:=(r->>'generationId')::uuid;
  guide uuid:=(r->>'referenceId')::uuid;
  original_plan jsonb;
  proof_hash text;
  prev uuid;
  locked_originals integer;
  garment_photos jsonb;
  garment_all jsonb;
  repeatable boolean;
  child uuid;
  again boolean:=coalesce((payload->>'recreate')::boolean,false);
  previous_id uuid:=(payload#>>'{retouch,previousGenerationId}')::uuid;
begin
  if r is null then
    if (op='submit' and payload ? 'retouch') or exists (
       select from jsonb_array_elements(p->'slots') s where s ? 'retouch')
    then raise exception using errcode='40001',message='retouch_conflict'; end if;
    return;
  end if;
  if (r->'version' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb,'5'::jsonb,'6'::jsonb,'7'::jsonb,'8'::jsonb,'9'::jsonb,'10'::jsonb)
      and (r->'version' not in ('9'::jsonb,'10'::jsonb) or (goal->>'scene'='apparel-catalog' and jsonb_typeof(goal->'apparel')='object'))
      and not exists (select from jsonb_array_elements(p->'slots') s where s ? 'retouch'
        and s#>'{retouch,version}' is distinct from case when r->>'version'<>'1' then r->'version' end)
      and r->>'stage' in ('preview','accepted') and
      r->>'mode' in ('first','reference') and jsonb_typeof(goal)='object' and not (goal ? 'retouch')
      and jsonb_typeof(r->'guideSlotIds')='array' and proof_id is not null
      and not exists(select from jsonb_array_elements(goal->'slots') s where s ? 'retouch')
      and jsonb_array_length(goal#>'{brief,productReferenceIds}')>0
      and goal#>'{brief,productReferenceIds}'=p#>'{brief,productReferenceIds}'
      and not exists(select from private.commerce_package_orders o where o.state->>'taskId'=tid::text)
     ) is distinct from true
  then raise exception using errcode='40001',message='retouch_conflict'; end if;

  if goal ? 'apparel' then
    select jsonb_agg(i->'id' order by ord), jsonb_agg(i->'id' order by ord) filter (where not i ? 'extract')
      into garment_all, garment_photos
      from jsonb_array_elements(goal#>'{apparel,presentation,inputs}') with ordinality v(i,ord);
    if garment_all is distinct from goal#>'{brief,productReferenceIds}' or garment_photos is null
      then raise exception using errcode='40001',message='retouch_conflict'; end if;
  end if;
  if r->'approvedOriginalIds' is distinct from (case when jsonb_array_length(garment_photos)>1 then garment_photos end)
    then raise exception using errcode='40001',message='retouch_conflict'; end if;

  perform 1 from public.reference_uploads u where u.id in
    (select value::uuid from jsonb_array_elements_text(original_ids)) and u.session_id=session_key
    and u.user_id=owner_id and u.status='active' and u.write_state='ready'
    and u.source_generation_id is null and u.upload_expires_at>clock_timestamp()
    order by u.id for share;
  get diagnostics locked_originals = row_count;
  if locked_originals<>jsonb_array_length(original_ids)
    then raise exception 'reference_expired_or_forbidden'; end if;

  if op in ('create','save') and exists (
    select from jsonb_array_elements(compiled) c join jsonb_array_elements(p->'slots') s on s->>'id'=c->>'slotId'
     where c#>'{config,referenceIds}' is distinct from s->'referenceIds')
    then raise exception using errcode='40001',message='retouch_conflict'; end if;

  if r->>'stage'='preview' then
    if (jsonb_array_length(p->'slots')=1 and (p#>>'{slots,0,id}')::uuid=proof_id
      and p#>>'{slots,0,retouch,kind}'='sample' and guide is null and gen is null
      and (r->>'mode'='first')=(exists(select from jsonb_array_elements(goal->'slots') s where s->>'id'=proof_id::text))
      and not exists(select from jsonb_array_elements_text(p#>'{slots,0,referenceIds}') v where not (original_ids ? v))
    ) is distinct from true then raise exception using errcode='40001',message='retouch_conflict'; end if;
  else
    select plan into original_plan from public.commerce_revisions where task_id=tid and revision=source_rev;
    if (op in ('save','submit') and (r->>'taskId')::uuid=tid
      and rev=source_rev+case when op='submit' then 1 else 0 end
      and original_plan#>>'{retouch,stage}'='preview'
      and (original_plan->'retouch')-'stage'=r-array['stage','taskId','revision','generationId','selectionVersion','referenceId']
      and (p-'retouch'-'slots')=(goal-'slots')
      and (select jsonb_agg(s->'id' order by ord) from jsonb_array_elements(p->'slots') with ordinality v(s,ord))
         =(select jsonb_agg(s->'id' order by ord) from jsonb_array_elements(goal->'slots') with ordinality v(s,ord))
      and (guide is not null)=(jsonb_array_length(r->'guideSlotIds')>0)
      and coalesce((select jsonb_agg(s->'id' order by ord) from jsonb_array_elements(p->'slots') with ordinality v(s,ord)
         where s#>>'{retouch,kind}'='guide'),'[]')=r->'guideSlotIds'
    ) is distinct from true then raise exception using errcode='40001',message='retouch_conflict'; end if;

    select c.compiled->>'hash' into proof_hash
      from public.commerce_selections s
      join private.commerce_compiled_slots c on c.task_id=s.task_id and c.revision=source_rev and c.slot_id=s.slot_id
      join public.commerce_run_items i on i.task_id=s.task_id and i.slot_id=s.slot_id and i.generation_id=s.generation_id
      join public.commerce_runs cr on cr.id=i.run_id and cr.revision<=source_rev
      join public.generations g on g.id=i.generation_id
      where s.task_id=tid and s.slot_id=proof_id and s.selection_version=(r->>'selectionVersion')::integer
       and s.generation_id=gen and s.compatibility_hash=c.compiled->>'hash' and i.compatibility_hash=s.compatibility_hash
       and g.status='succeeded' and g.asset_status='active' and g.asset_expires_at>clock_timestamp()
       and not exists(select from public.commerce_runs x join public.commerce_run_items xi on xi.run_id=x.id
         where x.task_id=tid and x.revision<=source_rev and xi.slot_id=proof_id and (x.created_at,x.id)>(cr.created_at,cr.id))
      for share of s,g;
    if proof_hash is null or (r->>'mode'='first' and op='save' and not exists (
      select from jsonb_array_elements(compiled) c where c->>'slotId'=proof_id::text and c->>'hash'=proof_hash))
    then raise exception using errcode='40001',message='retouch_conflict'; end if;

    if guide is not null then
      perform 1 from public.reference_uploads u where u.id=guide and u.user_id=owner_id
        and u.session_id=session_key and u.source_generation_id=gen and u.status='active'
        and u.write_state='ready' and u.upload_expires_at>clock_timestamp() for share;
      if not found then raise exception using errcode='40001',message='retouch_conflict'; end if;
    end if;
    if exists (
      select from jsonb_array_elements(p->'slots') s join jsonb_array_elements(goal->'slots') t
        on s->>'id'=t->>'id'
      where (case
        when s->>'id'=proof_id::text then s=original_plan#>'{slots,0}'
        when (r->'guideSlotIds') ? (s->>'id') then
          s#>>'{retouch,referenceId}'=guide::text and s-'retouch'-'referenceIds'=t-'referenceIds'
          and (s->'referenceIds')-guide::text=t->'referenceIds' and (s->'referenceIds') ? guide::text
          and (p ? 'apparel' or (s->'referenceIds')=(t->'referenceIds')||jsonb_build_array(guide))
        else s=t end) is distinct from true)
    then raise exception using errcode='40001',message='retouch_conflict'; end if;
  end if;

  if op='submit' then
    if payload#>>'{retouch,stage}' is distinct from r->>'stage' or
      (again and (previous_id is null or jsonb_array_length(payload->'slotIds')<>1)) or
      (not again and previous_id is not null)
      then raise exception using errcode='40001',message='retouch_conflict'; end if;
    for child in select value::uuid from jsonb_array_elements_text(payload->'slotIds') loop
      select i.generation_id,
        (g.status='succeeded' or (g.status='failed' and not private.commerce_review_required(g)
           and coalesce(g.error_code,'') not in ('user_cancelled','moderation','reference_expired','asset_expired')))
        into prev,repeatable
        from public.commerce_run_items i join public.commerce_runs cr on cr.id=i.run_id
          join public.generations g on g.id=i.generation_id
        join private.commerce_compiled_slots c on c.task_id=tid and c.revision=rev and c.slot_id=child
        where i.task_id=tid and i.slot_id=child and cr.revision<=rev
          and (cr.revision=rev or i.compatibility_hash=c.compiled->>'hash')
        order by cr.created_at desc,cr.id desc limit 1 for share of g;
      if (r->>'stage'='accepted' and child=proof_id) or prev is distinct from previous_id
        or (again and repeatable is distinct from true)
        then raise exception using errcode='40001',message='retouch_conflict'; end if;
    end loop;
    if r->>'stage'='preview' and jsonb_array_length(r->'guideSlotIds')>0 then
      perform private.check_retouch_capacity(owner_id,session_key);
    end if;
  end if;
end $$;
revoke all on function private.check_commerce_retouch(uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb) from public,anon,authenticated;

-- Splice only at the existing admission points. Abort the migration if a
-- future dispatcher changes any of them. Existing request replays run first.
do $migration$
declare
 d text:=pg_get_functiondef('private.commerce_dispatch(uuid,text,uuid,jsonb,text,jsonb,uuid)'::regprocedure);
 t text:=pg_get_functiondef('private.commerce_task_json(uuid)'::regprocedure);
 save_at text:='perform private.commerce_check_inputs(plan,p_user_id,session_uuid);';
 submit_at text:='reference_ids := product_ids || style_ids;';
 selection_at text:=$q$elsif p_operation='select' then$q$;
 expires_at text:=$q$r.plan#>'{brief,styleReferenceIds}' ? u.id::text$q$;
 check_call text:='perform private.check_commerce_retouch(p_user_id,session_uuid,p_task_id,task.revision,p_operation,plan,p_input,p_compiled);';
begin
 if position(save_at in d)=0 or position(submit_at in d)=0 or position(selection_at in d)=0 or position(expires_at in t)=0
   then raise exception 'unexpected_retouch_schema'; end if;
 d:=replace(d,save_at,save_at||chr(10)||'    '||check_call);
 d:=replace(d,submit_at,submit_at||chr(10)||'      '||check_call||$q$
      if plan#>>'{retouch,referenceId}' is not null then
        reference_ids:=array_append(reference_ids,(plan#>>'{retouch,referenceId}')::uuid);
      end if;$q$);
 d:=replace(d,selection_at,selection_at||$q$
      if plan#>>'{retouch,stage}'='accepted' and p_input->>'slotId'=plan#>>'{retouch,sampleId}'
        then raise exception using errcode='40001',message='retouch_conflict'; end if;$q$);
 t:=replace(t,expires_at,expires_at||$q$ or r.plan#>>'{retouch,referenceId}'=u.id::text
      or r.plan#>'{retouch,goal,brief,styleReferenceIds}' ? u.id::text$q$);
 execute d;
 execute t;
end $migration$;
