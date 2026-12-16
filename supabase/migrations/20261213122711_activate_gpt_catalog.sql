-- Immutable prices in hundredths of one credit. Activation is separate from schema deployment.
-- https://developers.openai.com/api/docs/pricing and https://www.chinamoney.com.cn/chinese/bkccpr/
insert into private.chat_usage_versions (version, tariff)
values (
  '2026-12-13.1',
  '{
    "model": "gpt-6.1-sol",
    "requestModel": "gpt-6.1-sol",
    "responseModels": ["gpt-6.1-sol"],
    "meteringVersion": 2,
    "serviceTier": "default",
    "cacheTtl": "30m",
    "inputPerMillionNano": "13417600000",
    "cachedInputPerMillionNano": "670880000",
    "cacheWritePerMillionNano": "16772000000",
    "outputPerMillionNano": "67088000000",
    "markupBps": 10000,
    "maxInputTokens": 32000,
    "maxOutputTokens": 4000,
    "evidence": "OpenAI Standard gpt-6.1-sol 2026-12-13 USD/1M 2/0.1/2.5/10; CFETS 2026-12-11 USD/CNY 6.7088; markup 100%"
  }'::jsonb
);
-- Keep the still-deployed site's existing image and optimization quotes intact.
insert into private.credit_price_versions (version, prices)
select '2026-12-13.1', prices || '[
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-flare","resolution":"1K","unitMinor":100,"label":"GPT Image 2.6 Flare · 1K"},
    {"operation":"image","provider":"openai","model":"gpt-image-2.6-sunburst","resolution":"1K","unitMinor":100,"label":"GPT Image 2.6 Sunburst · 1K"},
    {"operation":"optimize","provider":"gpt-6.1-sol","model":"gpt-6.1-sol","resolution":"","unitMinor":20,"label":"GPT-6.1 Sol 文字优化"}
  ]'::jsonb from private.credit_price_versions where version='2026-10-12.1';

-- A+ has one selected generation model per quote. Fixed unit prices include planning
-- and analysis. 0.50 is a retail pricing basis at 100% markup, not an actual invoice.
insert into private.commerce_package_cost_versions(version, costs)
select version, jsonb_build_object(
  'imageModel','gpt-image-2.6-flare','imageResolution','1K',
  'imageResponseModels',jsonb_build_array('gpt-image-2.6-flare'),
  'imageOutputNano','500000000','imageOutputLowNano','500000000',
  'imagePixelThreshold',1572864,'extraReferenceNano','53670400',
  'evidence','OpenAI Standard 2026-12-13. Fixed image budget, each extra reference estimated at 1000 image input tokens.'
) || (select jsonb_object_agg(role || field, val)
      from unnest(array['vision','planner']) as roles(role)
      cross join lateral jsonb_each(jsonb_build_object(
        'Model',tariff->'model','ResponseModels',tariff->'responseModels',
        'InputPerMillionNano',tariff->'inputPerMillionNano',
        'CachedInputPerMillionNano',tariff->'cachedInputPerMillionNano',
        'CacheWritePerMillionNano',tariff->'cacheWritePerMillionNano',
        'OutputPerMillionNano',tariff->'outputPerMillionNano',
        'MaxInputTokens',32000,'MaxOutputTokens',8000
      )) as kv(field,val))
from private.chat_usage_versions where version='2026-12-13.1';

insert into private.commerce_package_sale_versions(version,sale)
select '2026-12-13.1',jsonb_build_object(
  'settlement','fixed_images','markupBps',10000,'minimumMinor',50,'quoteSeconds',900,
  'priceEvidence','Owner approved 1.00 credit per successful image, including analysis and planning, 2026-12-13.',
  'sharedCostPolicy','include_once_if_any_success','minimumPolicy','whole_order','refund','successful_images',
  'imagePrices',jsonb_agg(jsonb_build_object('model',model,'resolution','1K','spec',spec,'estimatedUnitCostNano','500000000') order by model,spec))
from unnest(array['gpt-image-2.6-flare','gpt-image-2.6-sunburst']) as models(model)
cross join unnest(array['standard','desktop','mobile']) as specs(spec);
