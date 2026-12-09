-- The durable queue remains authoritative. A missed wake is recovered by cron.
create table private.generation_wakeup (
  singleton boolean primary key check (singleton),
  last_wake timestamptz not null
);
revoke all on private.generation_wakeup from public, anon, authenticated;
insert into private.generation_wakeup values (true, '-infinity');

create function private.wake_generation_worker() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target text; api_key text; worker_key text;
begin
  if not exists (select from cron.job where jobname='zimage-generation-worker' and active)
    or not pg_try_advisory_xact_lock(hashtextextended('zimage-worker-wakeup',0)) then return null; end if;
  update private.generation_wakeup set last_wake=clock_timestamp()
    where singleton and last_wake < clock_timestamp()-interval '2 seconds';
  if not found then return null; end if;
  select max(decrypted_secret) filter(where name='zimage_project_url'),
         max(decrypted_secret) filter(where name='zimage_secret_key'),
         max(decrypted_secret) filter(where name='zimage_worker_cron_secret')
    into target,api_key,worker_key from vault.decrypted_secrets
    where name in ('zimage_project_url','zimage_secret_key','zimage_worker_cron_secret');
  if target is null or api_key is null or worker_key is null then return null; end if;
  perform net.http_post(url:=target||'/functions/v1/generation-worker',
    headers:=jsonb_build_object('Content-Type','application/json','apikey',api_key,'x-worker-secret',worker_key),
    body:='{}'::jsonb,timeout_milliseconds:=120000);
  return null;
exception when others then
  raise warning 'generation_wakeup_deferred';
  return null;
end;
$$;
revoke all on function private.wake_generation_worker() from public, anon, authenticated;
create trigger wake_after_enqueue after insert on pgmq.q_image_generation
  for each statement execute function private.wake_generation_worker();

-- Cap simultaneous live claims across overlapping Edge invocations.
create index generation_work_live_lease on private.generation_work(lease_until)
  where phase in ('claimed','submitted','result','uploaded');
create or replace function public.claim_image_generation() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('zimage-generation-claim',0));
  if (select count(*) from private.generation_work where phase in ('claimed','submitted','result','uploaded')
      and lease_until>clock_timestamp() and deadline>clock_timestamp()) >= 4 then return null; end if;
  return private.claim_image_generation();
end;
$$;
revoke all on function public.claim_image_generation() from public,anon,authenticated;
grant execute on function public.claim_image_generation() to service_role;
