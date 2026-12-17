begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id,email,email_confirmed_at,is_anonymous)
values ('aa170000-0000-4000-8000-000000000001','apparel-limit@example.com',now(),false);
insert into public.sessions(id,user_id,title)
values ('aa170000-0000-4000-8000-000000000002','aa170000-0000-4000-8000-000000000001','Apparel references');
update private.provider_runtime_config set enabled = true where provider = 'openai';
update private.runtime_flags set enabled = true where flag = 'generation_enabled';
delete from private.provider_health_windows where provider = 'openai';

create function pg_temp.photo(i integer) returns uuid language sql as $$
  select md5('apparel-photo-' || i)::uuid
$$;
insert into public.reference_uploads(id,user_id,session_id,storage_path,original_filename,mime_type,size_bytes,width,height)
select pg_temp.photo(i),'aa170000-0000-4000-8000-000000000001','aa170000-0000-4000-8000-000000000002',
       'apparel-test/'||i||'.jpg',i||'.jpg','image/jpeg',100,600,800 from generate_series(1,11) i;

create function pg_temp.submit_refs(req text, n integer, scene text default null, source text default 'direct', skill text default null)
returns jsonb language sql as $$
  select private.submit_image_generation(
    'aa170000-0000-4000-8000-000000000001','aa170000-0000-4000-8000-000000000002',
    'Apparel references','openai','gpt-image-2.6-flare',
    jsonb_strip_nulls(jsonb_build_object('count',1,'aspectRatio','3:4','resolution','1K','scene',scene,
      'referenceIds',(select jsonb_agg(pg_temp.photo(i) order by i) from generate_series(1,n) i))),
    source,null,skill,null,req,req,gen_random_uuid())
$$;

select lives_ok($$select pg_temp.submit_refs('direct-four',4)$$,'four ordinary references still work');
select throws_ok($$select pg_temp.submit_refs('direct-five',5)$$,'22023','invalid_references','ordinary requests remain limited to four');
select lives_ok($$select pg_temp.submit_refs('apparel-five',5,'apparel-catalog')$$,'apparel accepts the fifth reference');
select lives_ok($$select pg_temp.submit_refs('apparel-ten',10,'apparel-catalog')$$,'apparel accepts ten references');
select is((select g.params->'referenceIds' from public.generations g join public.generation_batches b on g.batch_id=b.id
           where b.idempotency_key='apparel-ten' and b.user_id='aa170000-0000-4000-8000-000000000001'),
          (select jsonb_agg(pg_temp.photo(i) order by i) from generate_series(1,10) i),'worker receives all ten in upload order');
select throws_ok($$select pg_temp.submit_refs('apparel-eleven',11,'apparel-catalog')$$,'22023','invalid_references','eleven exceeds provider capacity');
select throws_ok($$select pg_temp.submit_refs('apparel-chat',5,'apparel-catalog','chat_tool')$$,'22023','invalid_references','chat cannot opt into the apparel limit');
select throws_ok($$select pg_temp.submit_refs('apparel-skill',5,'apparel-catalog','direct','white-background')$$,'22023','invalid_references','other skills keep their own limit');
select throws_ok($$select pg_temp.submit_refs('unknown-five',5,'unknown')$$,'22023','invalid_references','unknown scenes cannot raise the limit');
update public.reference_uploads set upload_expires_at = timezone('utc', now()) - interval '1 day' where id = pg_temp.photo(10);
select throws_ok($$select pg_temp.submit_refs('apparel-expired',10,'apparel-catalog')$$,'22023','reference_expired_or_forbidden','the last reference is also checked for expiry');
select is(pg_temp.submit_refs('apparel-ten',10,'apparel-catalog')->>'deduplicated','true','retry reuses the original batch');
select is((select count(*)::int from private.quota_ledger where user_id='aa170000-0000-4000-8000-000000000001' and entry_type='reserve'),3,
          'only the three admitted outputs reserve quota');
select * from finish();
rollback;
