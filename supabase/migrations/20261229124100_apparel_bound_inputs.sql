-- The task keeps every uploaded photo. Only the bound fabric slot can
-- narrow its ordered list to the selected crop and optional brand mark.
create or replace function private.garment_slot_inputs(plan jsonb, slot jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  photos jsonb := plan#>'{brief,productReferenceIds}';
  logos jsonb := plan#>'{brief,styleReferenceIds}';
  p jsonb := plan#>'{apparel,presentation}';
  focus jsonb := p->'fabricFocus';
  crop jsonb;
begin
  if (p->>'version')::int >= 16 and focus is not null and exists (
    select from jsonb_array_elements(plan#>'{apparel,modules}') m
    where m->>'id'='fabric' and m->>'slotId'=slot->>'id'
  ) then
    if not exists (select from jsonb_array_elements(p->'inputs') parent
        where parent->>'id'=focus->>'id' and parent->>'view'<>'detail'
          and not parent ? 'extract' and photos ? (parent->>'id')) then
      return photos || logos;
    end if;
    -- Same five-decimal normalization as garmentExtractKey after pointer drags.
    for crop in select e from jsonb_array_elements(p->'inputs') e
      where e->>'view'='detail' and e#>>'{extract,id}'=focus->>'id'
        and photos ? (e->>'id') and e->>'id'<>focus->>'id'
    loop
      if not exists (
        select from unnest(array['x','y','w','h']) k
        where jsonb_typeof(focus#>array['box',k]) is distinct from 'number'
          or jsonb_typeof(crop#>array['extract','box',k]) is distinct from 'number'
          or floor((focus#>>array['box',k])::float8 * 100000 + .5)
             <> floor((crop#>>array['extract','box',k])::float8 * 100000 + .5)
      ) then return jsonb_build_array(crop->>'id') || logos; end if;
    end loop;
  end if;
  return photos || logos;
end $$;
revoke all on function private.garment_slot_inputs(jsonb,jsonb) from public,anon,authenticated;

-- Preserve the existing module checks, upload locks and owner/expiry validation.
do $guard$
declare
  definition text := pg_get_functiondef('private.commerce_check_inputs(jsonb,uuid,uuid)'::regprocedure);
  before_v text := $q$s->'referenceIds' is distinct from sources$q$;
begin
  if position(before_v in definition)=0 then raise exception 'unexpected_commerce_check_inputs'; end if;
  execute replace(definition,before_v,$q$s->'referenceIds' is distinct from private.garment_slot_inputs(plan,s)$q$);
end $guard$;
