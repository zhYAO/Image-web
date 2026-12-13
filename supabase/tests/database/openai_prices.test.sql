begin;
select no_plan();
create temporary table openai_admin_fixture(input jsonb);
insert into openai_admin_fixture select jsonb_build_object('action','price','reason','Synthetic offline test, never a production tariff','actor','offline-test','apply',true,'requestId',gen_random_uuid(),'version','openai-test-only','prices',v.prices||'[{"operation":"chat","provider":"gpt-6.1-sol","model":"gpt-6.1-sol","resolution":"","unitMinor":17,"label":"Synthetic Sol"}]')from private.credit_price_versions v join private.credit_settings s on s.version=v.version;
select lives_ok($$select public.credit_admin(input)from openai_admin_fixture$$,'explicit audited price version admits approved OpenAI identities');
select is((select(public.credit_admin(input)->>'replayed')::boolean from openai_admin_fixture),true,'price-version replay is idempotent');
select throws_ok($$select public.credit_admin(input||jsonb_build_object('requestId',gen_random_uuid(),'version','bad-price','prices',(input->'prices')||'[{"operation":"image","provider":"openai","model":"guessed-model","resolution":"1K","unitMinor":1,"label":"Bad"}]'))from openai_admin_fixture$$,'P0001','invalid_credit_prices','unknown model cannot acquire a price');
select throws_ok($$select public.credit_admin(input||jsonb_build_object('requestId',gen_random_uuid(),'version','removed-price','prices','[]'::jsonb))from openai_admin_fixture$$,'P0001','invalid_credit_prices','new version preserves every existing identity');
select throws_ok($$select public.credit_admin(input||jsonb_build_object('requestId',gen_random_uuid(),'version','duplicate-price','prices',(input->'prices')||jsonb_build_array(input#>'{prices,0}')))from openai_admin_fixture$$,'P0001','invalid_credit_prices','duplicate identity is rejected');
select throws_ok($$select public.credit_admin(jsonb_set(input||jsonb_build_object('requestId',gen_random_uuid(),'version','large-price'),'{prices,0,unitMinor}','1000001'))from openai_admin_fixture$$,'P0001','invalid_credit_prices','out-of-range price is rejected');
select throws_ok($$select public.credit_admin(jsonb_set(input||jsonb_build_object('requestId',gen_random_uuid(),'version','string-price'),'{prices,0,unitMinor}','"100"'))from openai_admin_fixture$$,'P0001','invalid_credit_prices','string amount cannot corrupt numeric catalog');
select is(public.assert_chat_provider_available('openai'),false,'price publication never enables provider execution');
select ok((select current_prices.prices @> old_prices.prices
  from private.credit_price_versions current_prices, private.credit_price_versions old_prices
  where current_prices.version='2026-12-13.1' and old_prices.version='2026-10-12.1'),
  'shared catalog retains every price used by the previous website');
update private.credit_settings set version='2026-12-13.1' where singleton;
update private.chat_usage_settings set enabled=true,version='2026-12-13.1' where model='gpt-6.1-sol';
select is((select jsonb_object_agg((p->>'operation') || '/' || (p->>'model'),p->'unitMinor')
  from jsonb_array_elements(public.credit_dispatch(null,'catalog','{}')->'prices') p
  where p->>'provider' in ('gpt-6.1-sol','openai')),
  '{"chat/gpt-6.1-sol":162,"optimize/gpt-6.1-sol":20,"image/gpt-image-2.6-flare":100,"image/gpt-image-2.6-sunburst":100}'::jsonb,
  'the workspace receives both image prices, text optimization and the chat reserve cap');
select ok(private.chat_usage_amount(private.chat_usage_config('gpt-6.1-sol'),162,
  '{"providerRequestId":"quote-only","finishReason":"stop","resolvedModel":"gpt-6.1-sol","meteringVersion":2,
    "serviceTier":"default","cacheTtl":"30m","inputTokens":1000,"outputTokens":500,
    "cachedInputTokens":0,"cacheWriteTokens":0,"totalTokens":1500}')
  @> '{"captureMinor":10,"releaseMinor":152,"pendingMinor":0}'::jsonb,
  'standard usage settles once and releases the rest of the cap');
select finish();rollback;
