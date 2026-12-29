-- Checkpointing pixels and recording a completed Storage write are fenced
-- work transitions. Neither one changes the billable outcome of a processing
-- generation. Do not take the order FOR UPDATE lock on either hot path.
--
-- Keep the existing generation trigger: it runs when the generation becomes
-- terminal, while result.metering is still present. Keep the work trigger for
-- all corrections, rejections, unknowns, cancellations and terminal cleanup.
-- Other receipt/usage triggers still execute in the original transaction.
create or replace function private.commerce_package_work_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  oid uuid;
begin
  select order_id into oid from private.commerce_package_generations
    where generation_id = new.generation_id;
  if oid is null then return new; end if;

  if old.generation_id = new.generation_id
     and old.provider_outcome is null and new.provider_outcome is null
     and new.result is not null
     and ((old.phase = 'submitted' and new.phase = 'result' and old.result is null)
       or (old.phase = 'result' and new.phase = 'uploaded' and old.result is not null))
     and exists (
       select from public.generations g where g.id = new.generation_id
       and g.status = 'processing' and g.error_code is null
     ) then
    return new;
  end if;
  perform private.commerce_package_refresh(oid);
  return new;
end $$;
