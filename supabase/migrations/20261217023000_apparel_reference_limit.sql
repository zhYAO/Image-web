-- Apparel handoffs use direct generation, without the commerce skill's quota.
-- Change only the reference cap. Preserve ownership, expiry, billing and replay checks.
do $migration$
declare
  definition text := pg_get_functiondef(
    'private.submit_image_generation(uuid,uuid,text,text,text,jsonb,text,uuid,text,text,text,text,uuid)'::regprocedure
  );
  old_guard text := $guard$jsonb_array_length(p_config -> 'referenceIds') > (case when p_skill_id = 'commerce' then 10 else 4 end)$guard$;
  new_guard text := $guard$jsonb_array_length(p_config -> 'referenceIds') > (case
        when p_skill_id = 'commerce' then 10
        when p_source = 'direct' and p_skill_id is null and p_provider = 'openai'
          and p_config ->> 'scene' = 'apparel-catalog' then 10
        else 4 end)$guard$;
begin
  if length(definition) - length(replace(definition, old_guard, '')) <> length(old_guard) then
    raise exception 'unexpected_submit_image_reference_guard';
  end if;
  execute replace(definition, old_guard, new_guard);
end;
$migration$;
