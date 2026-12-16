begin;
select plan(1);
update private.credit_settings set enabled=true, version='2026-12-13.1' where singleton;
update private.provider_runtime_config set enabled=true where provider='gpt-6.1-sol';
do $check$
declare
 uid uuid := gen_random_uuid(); sid uuid := gen_random_uuid(); rid uuid := gen_random_uuid(); req uuid := gen_random_uuid();
 refs jsonb := jsonb_build_array(jsonb_build_object('id',rid,'role','product'));
 inp jsonb := jsonb_build_object('field','description','text','','imageContext',jsonb_build_object('sessionId',sid,'references',refs));
 payload jsonb := jsonb_build_object('input',inp,'payloadHash',repeat('a',64),'references',refs);
begin
 insert into auth.users(id,email,email_confirmed_at,is_anonymous) values(uid,uid::text||'@example.invalid',now(),false);
 perform public.credit_admin(jsonb_build_object('action','grant','userId',uid,'amountMinor',100,'actor','offline-test','reason','Image copy fixture','apply',true,'requestId',gen_random_uuid()));
 insert into public.sessions(id,user_id) values(sid,uid);
 insert into public.reference_uploads(id,user_id,session_id,storage_path,original_filename,mime_type,size_bytes,width,height,write_state,status,upload_expires_at)
 values(rid,uid,sid,uid::text||'/'||sid::text||'/references/'||rid::text||'.png','product.png','image/png',80,1,1,'ready','active',now()+interval '1 hour');
 perform public.credit_dispatch(uid,'text_start',jsonb_build_object('requestId',req,'operation','optimize','model','gpt-6.1-sol','billing',jsonb_build_object('version','2026-12-13.1','totalMinor',20),'input',inp));
 perform public.credit_dispatch(uid,'text_claim',jsonb_build_object('requestId',req));
 if (public.openai_text_relay(uid,req,'optimize','inspect',payload)->'references') is distinct from refs then raise exception 'not_ready'; end if;
 begin
  perform public.openai_text_relay(uid,req,'optimize','inspect',payload||'{"references":[]}'::jsonb);
  raise exception 'allowed_mismatch';
 exception when others then if sqlerrm <> 'reference_forbidden' then raise; end if; end;
 update public.reference_uploads set upload_expires_at=now()-interval '1 minute' where id=rid;
 begin
  perform public.openai_text_relay(uid,req,'optimize','inspect',payload);
  raise exception 'allowed_expired';
 exception when others then if sqlerrm <> 'reference_expired_or_forbidden' then raise; end if; end;
end $check$;
select pass('private image copy accepts the bound image and rejects replacement or expiry');
select finish();
rollback;
