-- Run once after verifying the Edge relay and local Web configuration. All changes are atomic.
do $activate$
declare
  v constant text := '2026-12-13.1';
  cfg jsonb;
  price jsonb;
begin
  perform 1 from private.credit_settings where singleton and enabled
    and version in ('2026-10-12.1','2026-12-10.1',v) for update;
  if not found then raise exception 'unexpected_active_catalog'; end if;
  if exists(select from private.commerce_package_orders where not settled) then raise exception 'active_package'; end if;
  if exists(select from private.commerce_package_settings where enabled and sale_version is distinct from v) then
    raise exception 'unexpected_active_package_version';
  end if;
  if not exists(select from cron.job where jobname='zimage-generation-worker' and active)
    or (select count(*) from private.runtime_flags where flag in ('upload_enabled','generation_enabled') and enabled)<>2
    then raise exception 'runtime_not_ready'; end if;
  update private.credit_settings set version=v where singleton;
  update private.chat_usage_settings set enabled=true, version=v where model='gpt-6.1-sol';
  if private.chat_usage_cap(private.chat_usage_config('gpt-6.1-sol')) is distinct from 162 then
    raise exception 'unexpected_chat_cap'; end if;
  if (select count(*) from private.credit_price_versions cross join lateral jsonb_array_elements(prices) p
      where version=v and p->>'provider' in ('openai','gpt-6.1-sol')) <> 3 then raise exception 'missing_prices'; end if;
  for price in select p from private.credit_price_versions cross join lateral jsonb_array_elements(prices) p
    where version=v and p->>'provider' in ('openai','gpt-6.1-sol') loop
    if (private.credit_quote(jsonb_build_array((price-'label'-'unitMinor')||'{"count":1}'::jsonb))->>'totalMinor')::int
      is distinct from (case when price->>'operation'='image' then 100 else 20 end) then raise exception 'price_mismatch'; end if;
  end loop;
  update private.commerce_package_settings set enabled=true,cost_version=v,sale_version=v where singleton;
  cfg := private.commerce_package_config();
  if (private.commerce_package_price(cfg,'{"modules":["品牌首屏"],"advanced":true,"referenceCount":1}')->>'totalMinor')::int is distinct from 200
    or (private.commerce_package_price(cfg,'{"modules":["品牌首屏"],"advanced":false,"referenceCount":1}')->>'totalMinor')::int is distinct from 100
    then raise exception 'package_mismatch'; end if;
  perform private.set_provider_runtime_enabled('gpt-6.1-sol', true, 'Owner approved GPT chat, 2026-12-13.1');
  perform private.set_provider_runtime_enabled('openai', true, 'Owner approved GPT images, 2026-12-13.1');
end;
$activate$;
