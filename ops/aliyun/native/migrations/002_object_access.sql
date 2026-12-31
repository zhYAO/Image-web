-- Recheck live ownership and retention even for a previously signed URL.
create index if not exists native_upload_object on public.reference_uploads(storage_path);
create index if not exists native_generated_object on public.generations(storage_path);

create function storage.can_read(o storage.objects) returns boolean
language sql stable set search_path='' as $$
  select exists (
    select 1 from (
      select r.user_id,r.session_id from public.reference_uploads r
        where o.bucket_id='uploads' and r.storage_bucket=o.bucket_id and r.storage_path=o.name
          and r.status='active' and r.upload_expires_at>now()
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
