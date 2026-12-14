begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

create temporary view app_relations as
select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm');

select is_empty($$
  select relname from app_relations
  where nspname = 'public' and relkind in ('r', 'p') and (not relrowsecurity or relacl is null)
$$, 'all public application tables require RLS and explicit privileges');

select is_empty($$
  select relname from app_relations
  where has_any_column_privilege('anon', oid, 'SELECT,INSERT,UPDATE,REFERENCES')
     or has_table_privilege('anon', oid, 'DELETE,TRUNCATE,TRIGGER')
$$, 'anonymous clients have no application data privileges, including column grants');

select is_empty($$
  select relname from app_relations
  where (nspname = 'private' and has_any_column_privilege('authenticated', oid, 'SELECT'))
     or has_any_column_privilege('authenticated', oid, 'INSERT,REFERENCES')
     or has_table_privilege('authenticated', oid, 'DELETE,TRUNCATE,TRIGGER')
$$, 'signed-in clients cannot read private tables, insert or delete application data');

select is_empty($$
  select r.relname, a.attname from app_relations r join pg_attribute a on a.attrelid = r.oid
  where a.attnum > 0 and not a.attisdropped
    and has_column_privilege('authenticated', r.oid, a.attnum, 'UPDATE')
    and (r.nspname, r.relname, a.attname) <> ('public', 'account_profiles', 'display_name')
$$, 'only the profile display name can be updated directly');

select is_empty($$
  select nspname from pg_namespace
  where nspname in ('private', 'pgmq', 'pgmq_public', 'langgraph')
    and (has_schema_privilege('anon', oid, 'USAGE') or has_schema_privilege('authenticated', oid, 'USAGE'))
$$, 'internal schemas are inaccessible to both client roles');

select is_empty($$
  select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not coalesce(p.proconfig @> array['search_path=""'], false)
$$, 'security definer functions use an empty search path');

select is_empty($$
  select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
      or (has_function_privilege('authenticated', p.oid, 'EXECUTE') and p.oid not in (
        'public.require_verified_user_id()'::regprocedure, 'public.request_account_deletion()'::regprocedure,
        'public.list_sessions_with_activity(uuid)'::regprocedure)))
$$, 'only reviewed client RPCs are executable, including default PUBLIC grants');

select is((select count(*) from storage.buckets where id in ('uploads', 'generated') and not public),
  2::bigint, 'both user asset buckets exist and are private');
select is((select count(*) from pg_class where relnamespace = 'storage'::regnamespace
  and relname in ('objects', 'buckets') and relrowsecurity), 2::bigint, 'Storage enforces row policies');
select is_empty($$
  select policyname from pg_policies where schemaname = 'storage' and tablename in ('objects', 'buckets')
    and permissive = 'PERMISSIVE' and roles && array['public', 'anon', 'authenticated']::name[]
$$, 'no direct client Storage access bypasses the authorized gateway');
select * from finish();
rollback;
