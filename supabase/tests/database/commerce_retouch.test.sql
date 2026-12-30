-- Disposable local PostgreSQL only. These calls execute the normal admission
-- and credit functions; no objects are uploaded and no provider is contacted.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
select set_config('request.jwt.claims','{}',true);
update private.runtime_flags set enabled=true where flag in ('generation_enabled','upload_enabled');
update private.provider_runtime_config set enabled=true where provider='openai';
delete from private.provider_health_windows where provider='openai';
update private.credit_settings set enabled=true where singleton;
create function pg_temp.rid(x text) returns uuid language sql immutable as $$ select md5('retouch:'||x)::uuid $$;
insert into auth.users(id,email,email_confirmed_at,is_anonymous) values(pg_temp.rid('owner'),'trial@test.invalid',now(),false);
insert into public.account_profiles(user_id) values(pg_temp.rid('owner')) on conflict do nothing;
insert into public.sessions(id,user_id,title) values(pg_temp.rid('session'),pg_temp.rid('owner'),'Shirt');
insert into public.reference_uploads(id,user_id,session_id,storage_path,original_filename,mime_type,size_bytes,width,height,upload_expires_at)
 select pg_temp.rid(k),pg_temp.rid('owner'),pg_temp.rid('session'),pg_temp.rid('owner')||'/'||pg_temp.rid('session')||'/references/'||k,
 k||'.png','image/png',100,100,100,now()+interval '1 day' from unnest(array['raw','guide','mark']) k;
select public.credit_dispatch(pg_temp.rid('owner'),'wallet','{}');

create temporary table retouch_values(k text primary key,v jsonb);
create function pg_temp.store(k text,v jsonb) returns void language sql as $$
 insert into retouch_values values(k,v) on conflict(k) do update set v=excluded.v
$$;
create function pg_temp.rv(x text) returns jsonb language sql stable as $$select v from retouch_values where k=x$$;
create function pg_temp.start_plan() returns jsonb language plpgsql as $$
declare
 raw uuid:=pg_temp.rid('raw'); logo uuid:=pg_temp.rid('mark');
 hero uuid:=pg_temp.rid('hero'); look uuid:=pg_temp.rid('look');
 s jsonb:=jsonb_build_object('provider','openai','model','gpt-image-2.6-flare','instruction','','exactText','',
   'resolution','1K','aspectRatio','3:4','referenceIds',jsonb_build_array(raw,logo));
 h jsonb:=s||jsonb_build_object('id',hero,'role','hero');
 a jsonb:=jsonb_build_object('id','hero','kind','ai','slotId',hero);
 target jsonb;
begin
 target:=jsonb_build_object('scene','apparel-catalog','templateId','soft-studio','editor','{"version":1}'::jsonb,
  'brief',jsonb_build_object('name','shirt','placement','main','facts','','sellingPoints','','platform','taobao',
   'productReferenceIds',jsonb_build_array(raw),'styleReferenceIds',jsonb_build_array(logo)),
  'apparel',jsonb_build_object('renderVersion',1,'logoReferenceId',logo,'sizeColumns','[]'::jsonb,'sizeRows','[]'::jsonb,
   'presentation',jsonb_build_object('version',17,'inputs',jsonb_build_array(jsonb_build_object('view','front','id',raw))),
   'modules',jsonb_build_array(a,jsonb_build_object('id','outfit','kind','ai','slotId',look))),
  'slots',jsonb_build_array(h,s||jsonb_build_object('id',look,'role','outfit')));
 return jsonb_set(target,'{apparel,modules}',jsonb_build_array(a))||jsonb_build_object(
  'slots',jsonb_build_array(h||'{"retouch":{"kind":"sample","neutral":false}}'),
  'retouch',jsonb_build_object('version',1,'stage','preview','mode','first','sampleId',hero,'goal',target,'guideSlotIds',jsonb_build_array(look)));
end $$;
create function pg_temp.compile_photos(p jsonb) returns jsonb language sql as $$
 select jsonb_agg(jsonb_build_object('slotId',s->>'id','prompt',s->>'role','hash',md5(s::text),
  'provider',s->>'provider','model',s->>'model','templateVersion','1','compilerVersion','retouch-1',
  'config',jsonb_build_object('aspectRatio','3:4','resolution','1K','count',1,'referenceIds',s->'referenceIds')))
 from jsonb_array_elements(p->'slots') s
$$;
create function pg_temp.write_photos(p jsonb,n integer) returns jsonb language plpgsql as $$
declare body jsonb:=jsonb_build_object('requestId',gen_random_uuid(),'sessionId',pg_temp.rid('session'),'expectedRevision',n,'plan',p);
begin
 return public.commerce_dispatch(pg_temp.rid('owner'),case when n=0 then 'create' else 'save' end,
   case when n>0 then (pg_temp.rv('preview')->>'id')::uuid end,body,md5(body::text),pg_temp.compile_photos(p),gen_random_uuid());
end $$;
create function pg_temp.buy(slot text,n integer,extra jsonb default '{}') returns jsonb language plpgsql as $$
declare u uuid:=pg_temp.rid('owner'); b jsonb; q jsonb;
begin
 b:=jsonb_build_object('taskId',pg_temp.rv('preview')->>'id','revision',n,'slotIds',jsonb_build_array(pg_temp.rid(slot)),
    'retouch',jsonb_build_object('stage',case when n=1 then 'preview' else 'accepted' end),'requestId',gen_random_uuid())||extra;
 q:=public.credit_dispatch(u,'quote',jsonb_build_object('action','commerce','input',b));
 return public.credit_dispatch(u,'commerce',b||jsonb_build_object('requestHash',md5(b::text),'correlationId',gen_random_uuid(),'billing',q-'items'));
end $$;
create function pg_temp.approved() returns jsonb language plpgsql as $$
declare p jsonb:=pg_temp.start_plan(); t jsonb:=p#>'{retouch,goal}'; g uuid:=pg_temp.rid('guide');
begin
 t:=jsonb_set(t,'{slots,0}',p#>'{slots,0}');
 t:=jsonb_set(t,'{slots,1}',(t#>'{slots,1}')||jsonb_build_object('referenceIds',jsonb_build_array(pg_temp.rid('raw'),g,pg_temp.rid('mark')),
    'retouch',jsonb_build_object('kind','guide','referenceId',g)));
 return t||jsonb_build_object('retouch',(p->'retouch')||jsonb_build_object('stage','accepted','referenceId',g,'generationId',pg_temp.rv('result'),
  'revision',1,'taskId',pg_temp.rv('shown')->'id','selectionVersion',pg_temp.rv('shown')#>'{selections,0,version}'));
end $$;
select throws_ok($$select pg_temp.write_photos(jsonb_set(pg_temp.start_plan(),'{retouch,approvedOriginalIds}', jsonb_build_array(pg_temp.rid('guide'))),0)$$,
 '40001','retouch_conflict','single-product approval cannot smuggle unrelated photograph IDs');
select throws_ok($$select pg_temp.write_photos(jsonb_set(pg_temp.start_plan(),'{retouch,goal,apparel,presentation,inputs,1}',
 jsonb_build_object('id',pg_temp.rid('other'),'view','back')),0)$$,
 '40001','retouch_conflict','an extra independent view needs an explicit ordered same-SKU confirmation');
savepoint check_version;
select throws_ok($$select pg_temp.write_photos(jsonb_set(pg_temp.start_plan(),'{retouch,version}','6'),0)$$,
 '40001','retouch_conflict','an unversioned shot cannot pass as a current master');
select lives_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','6'),'{slots,0,retouch,version}','6'),0)$$,
 'a versioned proof keeps its camera rules');
rollback to check_version;
select lives_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','7'),'{slots,0,retouch,version}','7'),0)$$,
 'new garment proofs preserve their resting-edge edition');
rollback to check_version;
select throws_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','8'),'{slots,0,retouch,version}','7'),0)$$,
 '40001','retouch_conflict','cannot inherit a different fitting edition for an existing photo');
select throws_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','11'),'{slots,0,retouch,version}','11'),0)$$,
 '40001','retouch_conflict','an unrecognised fitting edition is not sufficient even when both versions agree');
select lives_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','8'),'{slots,0,retouch,version}','8'),0)$$,
 'a worn photo may retain its source face and remove loose accessories');
rollback to check_version;
select lives_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','9'),'{slots,0,retouch,version}','9'),0)$$,
 'the garment support policy is persisted with the actual proof');
rollback to check_version;
select lives_ok($$select pg_temp.write_photos(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','10'),'{slots,0,retouch,version}','10'),0)$$,
 'edition ten is available for garment proofs');
rollback to check_version;
select throws_ok($$select pg_temp.write_photos(
 jsonb_set(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','10'),'{slots,0,retouch,version}','10'),
 '{retouch,goal,scene}','"product-set"'),0)$$,
 '40001','retouch_conflict','the latest edition is not available to other products');
select throws_ok($$select pg_temp.write_photos(
 jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','10'),'{slots,0,retouch,version}','9'),0)$$,
 '40001','retouch_conflict','the sample cannot switch editions within a plan');
select throws_ok($$select pg_temp.write_photos(
 jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','10'),'{slots,0,retouch,version}','10')
 #- '{retouch,goal,apparel}',0)$$,
 '40001','retouch_conflict','edition ten needs an actual garment definition');
rollback to check_version;
select throws_ok($$select pg_temp.write_photos(
 jsonb_set(jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','9'),'{slots,0,retouch,version}','9'),
 '{retouch,goal,scene}','"product-set"'),0)$$,
 '40001','retouch_conflict','the garment edition cannot be used for another scene');
select throws_ok($$select pg_temp.write_photos(
 jsonb_set(jsonb_set(pg_temp.start_plan(),'{retouch,version}','9'),'{slots,0,retouch,version}','9')
 #- '{retouch,goal,apparel}',0)$$,
 '40001','retouch_conflict','a garment proof requires the actual source presentation');
savepoint proof_included;
select pg_temp.store('preview',pg_temp.write_photos(pg_temp.start_plan(),0));
select throws_ok($$select pg_temp.buy('hero',1,'{"retouch":null}')$$,'40001','retouch_conflict','cannot omit the stage to bypass admission');
savepoint guide_budget;
update private.runtime_flags set enabled=false where flag='upload_enabled';
select throws_ok($$select pg_temp.buy('hero',1)$$,'P0001','feature_disabled:upload','no proof purchased with transfers disabled');
rollback to guide_budget;

insert into private.preview_usage_ledger(user_id,operation,metric,amount,business_key,correlation_id)
 values(pg_temp.rid('owner'),'upload','upload_count',64,'guide-quota',gen_random_uuid());
select throws_ok($$select pg_temp.buy('hero',1)$$,'P0001','retouch_quota_daily','no charge when a required upload is unavailable');
select is((select count(*) from private.credit_operations where user_id=pg_temp.rid('owner')),0::bigint,'no abandoned reservation');
select is((select count(*) from public.commerce_runs where task_id=(pg_temp.rv('preview')->>'id')::uuid),0::bigint,'no provider order');
update private.preview_usage_ledger set state='released' where business_key='guide-quota';
select lives_ok($$select pg_temp.buy('hero',1)$$,'released entries do not occupy an upload');
rollback to guide_budget;

insert into private.preview_usage_ledger(user_id,operation,metric,amount,business_key,correlation_id)
 values(pg_temp.rid('owner'),'upload','upload_count',64,'guide-quota',gen_random_uuid());
select pg_temp.store('preview',pg_temp.write_photos(jsonb_set(pg_temp.start_plan(),'{retouch,guideSlotIds}','[]'),0));
select lives_ok($$select pg_temp.buy('hero',1)$$,'an independent first delivery needs no promotion');
rollback to guide_budget;
insert into private.preview_usage_ledger(user_id,operation,metric,amount,business_key,correlation_id)
 values(pg_temp.rid('owner'),'upload','upload_bytes',500*1024*1024,'guide-quota',gen_random_uuid());
select throws_ok($$select pg_temp.buy('hero',1)$$,'P0001','retouch_quota_daily','platform volume fully consumed');
update private.preview_usage_ledger set created_at=now()-interval '1 day' where business_key='guide-quota';
select lives_ok($$select pg_temp.buy('hero',1)$$,'yesterday does not count towards this UTC day');
rollback to guide_budget;

insert into public.reference_uploads(id,user_id,session_id,storage_path,original_filename,mime_type,size_bytes,width,height,upload_expires_at)
 select pg_temp.rid('cap-'||k),pg_temp.rid('owner'),pg_temp.rid('session'),pg_temp.rid('owner')||'/'||pg_temp.rid('session')||'/references/cap-'||k,
 k||'.png','image/png',100,100,100,now()+interval '1 day' from generate_series(1,61) k;
select throws_ok($$select pg_temp.buy('hero',1)$$,'P0001','retouch_quota_session','no reservation when the session has no free references');
update public.reference_uploads set status='expired',write_state='pending' where id=pg_temp.rid('cap-61');
select throws_ok($$select pg_temp.buy('hero',1)$$,'P0001','retouch_quota_session','the last in-progress transfer also occupies the session slot');
update public.reference_uploads set write_state='ready' where id=pg_temp.rid('cap-61');
select lives_ok($$select pg_temp.buy('hero',1)$$,'63 active and one expired permit a new proof');
rollback to guide_budget;

insert into private.preview_usage_ledger(user_id,operation,metric,amount,business_key,correlation_id)
 values(pg_temp.rid('owner'),'upload','upload_count',63,'guide-quota',gen_random_uuid());
select lives_ok($$select pg_temp.buy('hero',1)$$,'one daily upload remains available');
select is((select sum(amount) from private.preview_usage_ledger where user_id=pg_temp.rid('owner') and metric='upload_count'),63::numeric,'the check does not reserve any upload');
rollback to guide_budget;

select pg_temp.store('ordered',pg_temp.buy('hero',1));
select pg_temp.store('result',pg_temp.rv('ordered')#>'{runs,0,items,0,generationId}');
update public.generations set status='succeeded',provider_submission_state='submitted',storage_bucket='generated',
 storage_path='phototest/'||id,asset_status='active',asset_expires_at=now()+interval '1 day'
 where id=(pg_temp.rv('result')#>>'{}')::uuid;
select pg_temp.store('shown',public.commerce_dispatch(pg_temp.rid('owner'),'get',(pg_temp.rv('preview')->>'id')::uuid,'{}','get',null,gen_random_uuid()));
select is(pg_temp.rv('shown')#>'{selections,0,generationId}',pg_temp.rv('result'),'the server selected the finished proof');
select throws_ok($$ select pg_temp.write_photos(pg_temp.approved(),0) $$,'40001','retouch_conflict','cannot create an adopted result');
select throws_ok($$ select pg_temp.write_photos(pg_temp.approved(),1) $$,'40001','retouch_conflict','plain upload cannot pose as a guided result');
update public.reference_uploads set source_generation_id=(pg_temp.rv('result')#>>'{}')::uuid where id=pg_temp.rid('guide');
select throws_ok($$ select pg_temp.write_photos(jsonb_set(pg_temp.approved(),'{retouch,selectionVersion}','99'),1) $$,
 '40001','retouch_conflict','another tab changed selection');
select throws_ok($$ select pg_temp.write_photos(jsonb_set(pg_temp.approved(),'{slots,0,role}','"different"'),1) $$,
 '40001','retouch_conflict','proof cannot be reused with a changed hash');
select throws_ok($$ select pg_temp.write_photos(jsonb_set(pg_temp.approved(),'{slots,1,referenceIds}',jsonb_build_array(pg_temp.rid('guide'),pg_temp.rid('mark'))),1) $$,
 'P0001','invalid_apparel_slots','real original remains required');
select throws_ok($$ select pg_temp.write_photos(jsonb_set(pg_temp.approved(),'{slots,1,referenceIds}',jsonb_build_array(pg_temp.rid('guide'),pg_temp.rid('raw'),pg_temp.rid('mark'))),1) $$,
 'P0001','invalid_apparel_slots','a guide cannot take the original position');
update public.reference_uploads set upload_expires_at=now()-interval '1 second' where id=pg_temp.rid('guide');
select throws_ok($$ select pg_temp.write_photos(pg_temp.approved(),1) $$,'40001','retouch_conflict','expired guide is rejected even if the original still exists');
update public.reference_uploads set upload_expires_at=now()+interval '1 day' where id=pg_temp.rid('guide');
savepoint no_cost_edit;
select pg_temp.store('edited',pg_temp.write_photos(pg_temp.start_plan(),1));
select throws_ok($$select pg_temp.buy('hero',2,'{"retouch":{"stage":"preview"}}')$$,
 '40001','retouch_conflict','resaving a compatible proof never authorizes a fresh first charge');
select pg_temp.store('adopted_after_edit',pg_temp.write_photos(jsonb_set(pg_temp.approved(),'{retouch,revision}','2'),2));
select is(pg_temp.rv('adopted_after_edit')#>'{selections,0,generationId}',pg_temp.rv('result'),'compatible proof survives a free edit');
select is((select count(*)::int from private.credit_operations where original_generation_id is not null),1,'no cost for compatible edits');
rollback to no_cost_edit;
select pg_temp.store('accepted',pg_temp.write_photos(pg_temp.approved(),1));
select ok(pg_temp.rv('accepted')->'referenceExpiresAt' ? pg_temp.rid('guide')::text,'expiry includes the auxiliary asset');
select throws_ok($$select public.commerce_dispatch(pg_temp.rid('owner'),'select',(pg_temp.rv('preview')->>'id')::uuid,
 jsonb_build_object('revision',2,'requestId',gen_random_uuid(),'slotId',pg_temp.rid('hero'),'generationId',pg_temp.rv('result'),'selectionVersion',0),
 'selection',null,gen_random_uuid())$$,'40001','retouch_conflict','changing an adopted selection requires a new revision');
update public.generations set asset_expires_at=now()-interval '1 second' where id=(pg_temp.rv('result')#>>'{}')::uuid;
select throws_ok($$select pg_temp.buy('look',2)$$,'40001','retouch_conflict','asset expiration between approval and payment prevents the charge');
update public.generations set asset_expires_at=now()+interval '1 day' where id=(pg_temp.rv('result')#>>'{}')::uuid;
select is(pg_temp.rv('accepted')#>'{brief,productReferenceIds}',jsonb_build_array(pg_temp.rid('raw')),'guide stays out of the product list');
select is(jsonb_array_length(pg_temp.rv('accepted')->'runs'),1,'adoption itself does not buy anything');
select throws_ok($$select pg_temp.buy('hero',2,'{"recreate":true}')$$,'40001','retouch_conflict','cannot charge the adopted proof again');
savepoint completed_guide;
insert into private.preview_usage_ledger(user_id,operation,metric,amount,business_key,correlation_id)
 values(pg_temp.rid('owner'),'upload','upload_count',64,'guide-quota',gen_random_uuid());
select lives_ok($$select pg_temp.buy('look',2)$$,'an existing guide needs no second promotion');
rollback to completed_guide;
select pg_temp.store('rest',pg_temp.buy('look',2));
select is(jsonb_array_length(pg_temp.rv('rest')#>'{runs,1,items}'),1,'only a new scene was charged');
select is((select config->'referenceIds' from public.generation_batches where id=(pg_temp.rv('rest')#>>'{runs,1,items,0,batchId}')::uuid),
   jsonb_build_array(pg_temp.rid('raw'),pg_temp.rid('guide'),pg_temp.rid('mark')),'actual provider queue gets raw, guide, mark');
update public.generations set status='failed',error_code='provider_error' where id=(pg_temp.rv('rest')#>>'{runs,1,items,0,generationId}')::uuid;
select throws_ok($$select pg_temp.buy('look',2)$$,'40001','retouch_conflict','a delayed second tab cannot re-buy even after a failure');
select throws_ok($$select pg_temp.buy('look',2,'{"recreate":true}')$$,'40001','retouch_conflict','retake needs a predecessor');
update public.generations set error_code='moderation' where id=(pg_temp.rv('rest')#>>'{runs,1,items,0,generationId}')::uuid;
select throws_ok($$select pg_temp.buy('look',2,jsonb_build_object('recreate',true,'retouch',jsonb_build_object(
 'stage','accepted','previousGenerationId',pg_temp.rv('rest')#>'{runs,1,items,0,generationId}')))$$,
 '40001','retouch_conflict','server-only retry restrictions remain in force');
update public.generations set error_code='provider_error' where id=(pg_temp.rv('rest')#>>'{runs,1,items,0,generationId}')::uuid;
select pg_temp.store('again',pg_temp.buy('look',2,jsonb_build_object('recreate',true,'retouch',jsonb_build_object(
 'stage','accepted','previousGenerationId',pg_temp.rv('rest')#>'{runs,1,items,0,generationId}'))));
select is(jsonb_array_length(pg_temp.rv('again')->'runs'),3,'a single confirmed retake buys exactly one new shot');
select is((select count(*)::int from private.credit_operations where original_generation_id is not null),3,'no other reservation was created');
rollback to proof_included;
-- A separate proof is paid once, and never becomes one of the purchased outputs.
create function pg_temp.extra() returns jsonb language plpgsql as $$
declare
 p jsonb:=pg_temp.start_plan();
 t jsonb:=p#>'{retouch,goal}';
 s jsonb:=jsonb_set(p#>'{slots,0}','{retouch,neutral}','true');
begin
 t:=jsonb_set(t,'{slots}',jsonb_build_array(t#>'{slots,1}'));
 t:=jsonb_set(t,'{apparel,modules}',jsonb_build_array(t#>'{apparel,modules,1}'));
 p:=jsonb_set(p,'{slots,0}',s);
 p:=jsonb_set(p,'{retouch,mode}','"reference"');
 return jsonb_set(p,'{retouch,goal}',t);
end $$;
savepoint separate_proof;
select pg_temp.store('preview',pg_temp.write_photos(pg_temp.extra(),0));
select pg_temp.store('ordered',pg_temp.buy('hero',1));
select pg_temp.store('result',pg_temp.rv('ordered')#>'{runs,0,items,0,generationId}');
update public.generations set status='succeeded',provider_submission_state='submitted',storage_bucket='generated',
 storage_path='phototest/'||id,asset_status='active',asset_expires_at=now()+interval '1 day'
 where id=(pg_temp.rv('result')#>>'{}')::uuid;
select pg_temp.store('shown',public.commerce_dispatch(pg_temp.rid('owner'),'get',(pg_temp.rv('preview')->>'id')::uuid,'{}','get',null,gen_random_uuid()));
update public.reference_uploads set source_generation_id=(pg_temp.rv('result')#>>'{}')::uuid where id=pg_temp.rid('guide');
select pg_temp.store('extra_accepted',pg_temp.write_photos(
  (pg_temp.extra()#>'{retouch,goal}')||jsonb_build_object(
    'slots',jsonb_build_array(pg_temp.approved()#>'{slots,1}'),
    'retouch',(pg_temp.approved()->'retouch')||(pg_temp.extra()->'retouch')||'{"stage":"accepted"}'::jsonb
  ),1));
select is(jsonb_array_length(pg_temp.rv('extra_accepted')->'selections'),0,'no approved deliverables before the actual second purchase');
select is(pg_temp.rv('extra_accepted')#>>'{slots,0,id}',pg_temp.rid('look')::text,'no reference-only proof in final delivery');
select is(jsonb_array_length(pg_temp.buy('look',2)->'runs'),2,'proof evidence survives even when the current slot list excludes it');
select is((select count(*)::int from private.credit_operations where original_generation_id is not null),2,'one preview plus one deliverable');
rollback to separate_proof;

-- A product-only proof must never leak a style image into its first purchase.
-- On adoption retain the actual style reference in place and append the
-- guide after it, outside both the original SKU list and the style list.
create function pg_temp.styled_product() returns jsonb language plpgsql as $$
declare
 p jsonb:=pg_temp.extra()-'apparel';
 t jsonb:=(p#>'{retouch,goal}')-'apparel';
begin
 t:=t||'{"scene":"clone"}';
 t:=jsonb_set(t,'{brief,cloneMode}','"style"');
 p:=p||'{"scene":"product-main"}';
 p:=jsonb_set(p,'{brief,styleReferenceIds}','[]');
 p:=jsonb_set(p,'{slots,0,referenceIds}',jsonb_build_array(pg_temp.rid('raw')));
 p:=jsonb_set(p,'{retouch,version}','2');
 p:=jsonb_set(p,'{slots,0,retouch,version}','2');
 return jsonb_set(p,'{retouch,goal}',t);
end $$;
select pg_temp.store('preview',pg_temp.write_photos(pg_temp.styled_product(),0));
select ok(pg_temp.rv('preview')->'referenceExpiresAt' ? pg_temp.rid('mark')::text,'future style also has an expiry before adoption');
select pg_temp.store('ordered',pg_temp.buy('hero',1));
select is((select config->'referenceIds' from public.generation_batches where id=(pg_temp.rv('ordered')#>>'{runs,0,items,0,batchId}')::uuid),
 jsonb_build_array(pg_temp.rid('raw')),'the product-only proof excludes the style image');
select pg_temp.store('result',pg_temp.rv('ordered')#>'{runs,0,items,0,generationId}');
update public.generations set status='succeeded',provider_submission_state='submitted',storage_bucket='generated',
 storage_path='phototest/'||id,asset_status='active',asset_expires_at=now()+interval '1 day'
 where id=(pg_temp.rv('result')#>>'{}')::uuid;
select pg_temp.store('shown',public.commerce_dispatch(pg_temp.rid('owner'),'get',(pg_temp.rv('preview')->>'id')::uuid,'{}','get',null,gen_random_uuid()));
update public.reference_uploads set source_generation_id=(pg_temp.rv('result')#>>'{}')::uuid where id=pg_temp.rid('guide');
select pg_temp.store('target',pg_temp.styled_product()#>'{retouch,goal}');
select pg_temp.store('styled',jsonb_set(pg_temp.rv('target'),'{slots,0}',
 (pg_temp.rv('target')#>'{slots,0}')||jsonb_build_object('retouch',jsonb_build_object('version',2,'kind','guide','referenceId',pg_temp.rid('guide')),
  'referenceIds',jsonb_build_array(pg_temp.rid('raw'),pg_temp.rid('mark'),pg_temp.rid('guide'))))||
 jsonb_build_object('retouch',(pg_temp.approved()->'retouch')||(pg_temp.styled_product()->'retouch')||'{"stage":"accepted"}'::jsonb));
select throws_ok($$select pg_temp.write_photos(jsonb_set(pg_temp.rv('styled'),'{slots,0,referenceIds}',
 jsonb_build_array(pg_temp.rid('raw'),pg_temp.rid('guide'),pg_temp.rid('mark'))),1)$$,'40001','retouch_conflict','cannot replace the position of an actual style image');
select pg_temp.store('styled_saved',pg_temp.write_photos(pg_temp.rv('styled'),1));
select is(pg_temp.rv('styled_saved')#>'{brief,styleReferenceIds}',jsonb_build_array(pg_temp.rid('mark')),'only the selected style reference occupies the style list');
select pg_temp.store('styled_paid',pg_temp.buy('look',2));
select is((select config->'referenceIds' from public.generation_batches where id=(pg_temp.rv('styled_paid')#>>'{runs,1,items,0,batchId}')::uuid),
 jsonb_build_array(pg_temp.rid('raw'),pg_temp.rid('mark'),pg_temp.rid('guide')),'worker receives the original, actual style reference and approved guide in order');
select finish();
rollback;
