-- A legacy default stores timezone('utc', now()) into timestamptz. Transactions
-- on a host whose system clock is not UTC must apply the same interpretation.
do $zone$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'UTC');
end $zone$;
alter role zimage_app set timezone to 'UTC';

-- No direct storage access by anonymous or signed-in SQL roles. Only a trusted
-- service call may authorize a live asset after its write is fully finalized.
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
alter table storage.pending_unlinks enable row level security;
alter table auth.sessions enable row level security;
alter table auth.users enable row level security;
alter table auth.challenges enable row level security;

create or replace function storage.can_read(o storage.objects) returns boolean
language sql stable set search_path='' as $$
  select exists (
    select 1 from (
      select r.user_id,r.session_id from public.reference_uploads r
        where o.bucket_id='uploads' and r.storage_bucket=o.bucket_id and r.storage_path=o.name
          and r.status='active' and r.write_state='ready' and r.upload_expires_at>now()
      union all
      select b.user_id,b.session_id from public.generations g
        join public.generation_batches b on b.id=g.batch_id
        where o.bucket_id='generated' and g.storage_bucket=o.bucket_id and g.storage_path=o.name
          and g.status='succeeded' and g.asset_status='active' and (g.asset_expires_at is null or g.asset_expires_at>now())
    ) a
    join public.sessions s on s.id=a.session_id and s.user_id=a.user_id and s.status='active'
    join public.account_profiles p on p.user_id=a.user_id and p.status='active'
    join auth.users u on u.id=a.user_id and u.deleted_at is null and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=now())
    where split_part(o.name,'/',1)=a.user_id::text and split_part(o.name,'/',2)=a.session_id::text
  )
$$;
revoke all on function storage.can_read(storage.objects) from public;
grant execute on function storage.can_read(storage.objects) to service_role;
