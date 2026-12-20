begin;
select no_plan();
select has_function('public','openai_text_relay',array['uuid','uuid','text','text','jsonb'],'OpenAI non-streaming stage relay exists');
select ok(has_function_privilege('service_role','public.openai_text_relay(uuid,uuid,text,text,jsonb)','execute'),'service_role executes openai_text_relay');
select ok(not has_function_privilege('authenticated','public.openai_text_relay(uuid,uuid,text,text,jsonb)','execute'),'browser cannot invoke openai_text_relay');
select ok(not has_table_privilege('service_role','private.openai_stage_calls','select'),'stage claims are private');
-- The additive GPT migration retains service-only relays to finish existing operations.
select ok(has_function_privilege('service_role',relay,'execute')
          and not has_function_privilege('anon',relay,'execute')
          and not has_function_privilege('authenticated',relay,'execute'),
          relay || ' stays restricted to the service role')
from (values ('public.doubao_text_relay(uuid,uuid,text,text,jsonb)'),
             ('public.doubao_chat_relay(uuid,uuid,text,text,text)')) as legacy(relay);
select ok(to_regprocedure('public.apparel_dispatch(uuid,text,jsonb)') is null,'apparel_dispatch is dropped');

insert into auth.users(id,email,email_confirmed_at,is_anonymous)values
  ('aaaaaaaa-1111-4111-8111-000000000001','stage-relay@example.invalid',now(),false),
  ('aaaaaaaa-1111-4111-8111-000000000002','stage-relay2@example.invalid',now(),false);
update private.credit_settings set enabled=true,version='2026-12-10.1' where singleton;
select ok(not exists(select from private.credit_price_versions p, jsonb_array_elements(p.prices) item
  where p.version='2026-12-10.1' and item->>'model'='doubao'), 'GPT-only prices do not fund legacy models');
update private.provider_runtime_config set enabled=true where provider='gpt-6.1-sol';

create function pg_temp.opt_relay(a text,r uuid,p jsonb,u uuid default 'aaaaaaaa-1111-4111-8111-000000000001')returns jsonb language sql as $$
  select public.openai_text_relay(u,r,'optimize',a,p)
$$;

select throws_ok($$select pg_temp.opt_relay('claim','bbbbbbbb-1111-4111-8111-000000000001',jsonb_build_object('payloadHash',repeat('a',64),'input',jsonb_build_object('field','prompt','text','hello')))$$,'P0001','relay_not_authorized','unfunded optimize cannot claim');

select public.credit_dispatch('aaaaaaaa-1111-4111-8111-000000000001','text_start',jsonb_build_object('requestId','bbbbbbbb-1111-4111-8111-000000000001','operation','optimize','model','gpt-6.1-sol','billing',jsonb_build_object('version','2026-12-10.1','totalMinor',11),'input',jsonb_build_object('field','prompt','text','hello')));
select public.credit_dispatch('aaaaaaaa-1111-4111-8111-000000000001','text_claim',jsonb_build_object('requestId','bbbbbbbb-1111-4111-8111-000000000001'));

create temporary table opt_payload as select jsonb_build_object('payloadHash',repeat('a',64),'input',jsonb_build_object('field','prompt','text','hello')) v;
select throws_ok($$select public.doubao_text_relay('aaaaaaaa-1111-4111-8111-000000000001',
  'bbbbbbbb-1111-4111-8111-000000000001','optimize','claim',(select v from opt_payload))$$,
  'P0001','relay_not_authorized','a funded GPT optimization cannot be claimed by the legacy relay');
select throws_ok($$select pg_temp.opt_relay('claim','bbbbbbbb-1111-4111-8111-000000000001',(select v from opt_payload),'aaaaaaaa-1111-4111-8111-000000000002')$$,'P0001','relay_not_authorized','other owner cannot claim optimize');
select throws_ok($$select pg_temp.opt_relay('claim','bbbbbbbb-1111-4111-8111-000000000001',jsonb_build_object('payloadHash',repeat('a',64),'input',jsonb_build_object('field','prompt','text','tampered')))$$,'P0001','idempotency_conflict','tampered optimize input is rejected');
select is(pg_temp.opt_relay('inspect','bbbbbbbb-1111-4111-8111-000000000001',(select v from opt_payload))->>'model','gpt-6.1-sol','inspect resolves frozen gpt-6.1-sol model');
select is(pg_temp.opt_relay('claim','bbbbbbbb-1111-4111-8111-000000000001',(select v from opt_payload))->>'action','start','optimize claims once');
select throws_ok($$select pg_temp.opt_relay('claim','bbbbbbbb-1111-4111-8111-000000000001',(select v from opt_payload))$$,'P0001','relay_result_pending','duplicate claim stays pending');
select pg_temp.opt_relay('result','bbbbbbbb-1111-4111-8111-000000000001',(select v||jsonb_build_object('receipt',jsonb_build_object('text','optimized copy','model','gpt-6.1-sol','providerRequestId','chatcmpl-opt-1')) from opt_payload));
select is(pg_temp.opt_relay('read','bbbbbbbb-1111-4111-8111-000000000001',(select v from opt_payload))#>>'{receipt,text}','optimized copy','saved optimize receipt replays');
select throws_ok($$select pg_temp.opt_relay('result','bbbbbbbb-1111-4111-8111-000000000001',(select v||jsonb_build_object('receipt',jsonb_build_object('text','changed','model','gpt-6.1-sol')) from opt_payload))$$,'P0001','idempotency_conflict','completed optimize receipt cannot be altered');

select public.credit_dispatch('aaaaaaaa-1111-4111-8111-000000000001','text_start',jsonb_build_object('requestId','bbbbbbbb-1111-4111-8111-000000000002','operation','optimize','model','gpt-6.1-sol','billing',jsonb_build_object('version','2026-12-10.1','totalMinor',11),'input',jsonb_build_object('field','prompt','text','refund-me')));
select public.credit_dispatch('aaaaaaaa-1111-4111-8111-000000000001','text_claim',jsonb_build_object('requestId','bbbbbbbb-1111-4111-8111-000000000002'));
select is((pg_temp.opt_relay('reject_not_started','bbbbbbbb-1111-4111-8111-000000000002',jsonb_build_object('input',jsonb_build_object('field','prompt','text','refund-me')))->>'notStarted')::boolean,true,'unstarted optimize proves full release');
select is((select status from private.credit_operations where business_key='text:bbbbbbbb-1111-4111-8111-000000000002'),'refunded','reject_not_started refunds reservation');

select finish();
rollback;
