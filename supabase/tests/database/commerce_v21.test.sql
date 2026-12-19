-- Run only on an isolated database. Nothing here calls Storage or a provider.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
update private.runtime_flags set enabled=true where flag='generation_enabled';
update private.provider_runtime_config set enabled=true where provider='openai';
delete from private.provider_health_windows where provider='openai';
update private.credit_settings set enabled=true,version='2026-12-13.1' where singleton;
select set_config('request.jwt.claims','{}',true);

create function pg_temp.v21(n integer, kind text) returns jsonb language plpgsql as $$
declare
 u uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); own uuid; rid uuid;
 photos jsonb:='[]'; styles jsonb:='[]'; logo uuid; slot_id uuid:=gen_random_uuid();
 task jsonb; s jsonb; plan jsonb; req uuid:=gen_random_uuid(); body jsonb; q jsonb;
 compiled jsonb; cfg jsonb; receipt jsonb; state jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at,is_anonymous) values(u,u::text||'@test.invalid',now(),false);
 insert into public.account_profiles(user_id) values(u) on conflict do nothing;
 insert into public.sessions(id,user_id,title) values(sid,u,'V2.1');
 own:=sid;
 if kind='foreign' then
   own:=gen_random_uuid();
   insert into public.sessions(id,user_id,title) values(own,u,'Other session');
 end if;
 for i in 1..n loop
   rid:=gen_random_uuid();
   insert into public.reference_uploads(id,user_id,session_id,storage_path,original_filename,mime_type,size_bytes,width,height,upload_expires_at)
    values(rid,u,own,u::text||'/'||own::text||'/references/'||rid::text,'test.png',
      case when kind='jpeg-logo' and i=n then 'image/jpeg' else 'image/png' end,10,1,1,
      now()+case when kind='expired' then interval '-1 hour' else interval '1 hour' end);
   if (kind='detail' and i>1) or (kind in ('logo','jpeg-logo') and i=n) then
     styles:=styles||jsonb_build_array(rid);
     if kind<>'detail' then logo:=rid; end if;
   else photos:=photos||jsonb_build_array(rid); end if;
 end loop;
 if kind='duplicate' then photos:=photos||photos; end if;
 s:=jsonb_build_object('id',slot_id,'role','hero','instruction','','exactText','','referenceIds',photos||styles,
    'provider','openai','model','gpt-image-2.6-flare','aspectRatio','1:1','resolution','1K');
 cfg:=jsonb_build_object('aspectRatio','1:1','resolution','1K','count',1,'referenceIds',photos||styles);
 compiled:=jsonb_build_array(jsonb_build_object('slotId',slot_id,'prompt','photo','hash',md5(s::text),'provider',s->>'provider',
    'model',s->>'model','templateVersion','1','compilerVersion','commerce-8','config',cfg));
 plan:=jsonb_build_object('scene',case when kind='detail' then 'detail' else 'apparel-catalog' end,'templateId','soft-studio',
    'brief',jsonb_build_object('name','Test','facts','','sellingPoints','','platform','taobao','placement','main','productReferenceIds',photos,'styleReferenceIds',styles),
    'slots',jsonb_build_array(s));
 if kind<>'detail' then
   plan:=plan||jsonb_build_object('apparel',jsonb_strip_nulls(jsonb_build_object(
     'renderVersion',1,'logoReferenceId',logo,'fabric',case when kind='blank' then '' else 'linen' end,
     'sizeColumns','[]'::jsonb,'sizeRows','[]'::jsonb,
     'modules',jsonb_build_array(jsonb_build_object('id','size','kind','rendered'),
      jsonb_build_object('id','hero','kind','ai','slotId',case when kind='detached' then gen_random_uuid() else slot_id end)))));
 end if;
 plan:=plan||'{"editor":{"version":1}}'::jsonb;
 body:=jsonb_build_object('requestId',gen_random_uuid(),'sessionId',sid,'plan',plan);
 task:=public.commerce_dispatch(u,'create',null,body,md5(body::text),compiled,gen_random_uuid());
 perform public.credit_dispatch(u,'wallet','{}');
 perform public.credit_admin(jsonb_build_object('action','grant','userId',u,'amountMinor',1000,
    'reason','Local disposable contract','actor','database test','requestId',gen_random_uuid(),'apply',true));
 body:=jsonb_build_object('taskId',task->>'id','revision',1,'slotIds',jsonb_build_array(slot_id),'requestId',req);
 q:=public.credit_dispatch(u,'quote',jsonb_build_object('action','commerce','input',body));
 body:=body||jsonb_build_object('requestHash',md5(body::text),'correlationId',gen_random_uuid(),'billing',q-'items');
 receipt:=public.credit_dispatch(u,'commerce',body);
 if kind in ('pending','review','unknown','failed','storage_error','result_pending_storage','missing') then
   if kind in ('unknown','review','storage_error','result_pending_storage','failed') then
     update public.generations set status='failed',
       error_code=case when kind='failed' then 'provider_error' else kind end
       where id=(receipt#>>'{runs,0,items,0,generationId}')::uuid;
   end if;
   if kind in ('pending','unknown') then
     return public.commerce_dispatch(u,'save',(task->>'id')::uuid,
      jsonb_build_object('requestId',gen_random_uuid(),'expectedRevision',1,'plan',plan),'save',compiled,gen_random_uuid());
   end if;
   state:=public.commerce_dispatch(u,'get',(task->>'id')::uuid,
    jsonb_build_object('requestId',case when kind='missing' then gen_random_uuid() else req end),'lookup',null,gen_random_uuid());
   return jsonb_build_object('item',state#>'{runs,0,items,0}','admission',state#>>'{admission,state}');
 end if;
 state:=public.commerce_dispatch(u,'get',(task->>'id')::uuid,jsonb_build_object('requestId',req),'get',null,gen_random_uuid());
 return jsonb_build_object('frozen',(public.credit_dispatch(u,'wallet','{}')->>'frozenMinor')::integer,
    'items',jsonb_array_length(receipt#>'{runs,0,items}'),'state',state#>>'{admission,state}',
    'references',(select count(*) from jsonb_object_keys(state->'referenceExpiresAt')));
end $$;
select is(pg_temp.v21(10,'photos'),'{"frozen":100,"items":1,"state":"accepted","references":10}'::jsonb,'ten photos, one AI slot, no rendered charge');
select is(pg_temp.v21(10,'logo')->>'frozen','100','nine photos and PNG logo');
select is(pg_temp.v21(10,'detail')->>'items','1','A+ accepts one photo and nine style images');
select throws_ok($$select pg_temp.v21(11,'logo')$$,null,null,'11 references');
select throws_ok($$select pg_temp.v21(11,'detail')$$,null,null,'A+ over limit');
select throws_ok($$select pg_temp.v21(2,'jpeg-logo')$$,'P0001','reference_expired_or_forbidden','logo requires PNG');
select throws_ok($$select pg_temp.v21(1,'duplicate')$$,'P0001','reference_expired_or_forbidden','duplicate');
select throws_ok($$select pg_temp.v21(1,'foreign')$$,'P0001','reference_expired_or_forbidden','another session');
select throws_ok($$select pg_temp.v21(1,'expired')$$,'P0001','reference_expired_or_forbidden','expired');
select throws_ok($$select pg_temp.v21(1,'blank')$$,'P0001','invalid_apparel_size','empty rendered module');
select throws_ok($$select pg_temp.v21(1,'detached')$$,'P0001','invalid_apparel_slots','unbound slot');
select throws_ok($$select pg_temp.v21(1,'pending')$$,'P0001','commerce_pending_result','no revision while V2.1 generation is active');
select throws_ok($$select pg_temp.v21(1,'unknown')$$,'P0001','commerce_pending_result','no revision with an unknown result');
select is(pg_temp.v21(1,'missing')->>'admission','unknown','absence of a receipt never proves rejection');
select is(pg_temp.v21(1,'failed')#>>'{item,canRetry}','true','ordinary terminal failures can be retried');
select ok(pg_temp.v21(1,reason)->'item' @> '{"needsReview":true,"canRetry":false}'::jsonb,reason||' requires review')
from unnest(array['review','storage_error','result_pending_storage']) reason;
select * from finish();
rollback;
