-- Install in a dedicated ZImage PostgreSQL cluster, never in a shared database.
-- The login has no default privileges. Each transaction chooses a role explicitly.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role zimage_app login noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant authenticated, service_role to zimage_app;
revoke create on schema public from public;
create schema auth;
create schema storage;
create schema extensions;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  is_anonymous boolean not null default false,
  raw_user_meta_data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  banned_until timestamptz
);
create unique index users_active_email on auth.users(lower(email))
  where deleted_at is null and not is_anonymous;
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  purpose text not null default 'login' check (purpose in ('login', 'recovery')),
  created_at timestamptz not null default now(),
  not_after timestamptz not null
);
create index sessions_by_user on auth.sessions(user_id);
create index sessions_by_expiry on auth.sessions(not_after);
create table auth.challenges (
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('signup', 'recovery')),
  token_hash text not null,
  expires_at timestamptz not null,
  attempts smallint not null default 0 check(attempts between 0 and 5),
  primary key (user_id, purpose)
);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select (auth.jwt()->>'sub')::uuid
$$;

-- The application stores opaque immutable files outside the web root. The DB
-- is authoritative for admission, lookup, deletion and queue finalization.
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null check (not public),
  file_size_limit bigint not null,
  allowed_mime_types text[] not null
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null,
  metadata jsonb not null,
  created_at timestamptz not null default now(),
  unique(bucket_id, name)
);
create table storage.pending_unlinks (
  id uuid primary key,
  created_at timestamptz not null default now()
);
grant usage on schema storage to service_role;
grant select on storage.buckets to service_role;
grant select, insert, update, delete on auth.users, auth.sessions, auth.challenges,
  storage.objects, storage.pending_unlinks to service_role;

-- Implement only the single durable FIFO used by this project, using core
-- PostgreSQL. Enqueue and archive participate in the business transaction.
create schema pgmq;
create table pgmq.q_image_generation (
  msg_id bigint generated always as identity primary key,
  read_ct integer not null default 0,
  enqueued_at timestamptz not null default now(),
  vt timestamptz not null default now(),
  message jsonb not null
);
create index image_generation_visible on pgmq.q_image_generation(vt,msg_id);
create table pgmq.a_image_generation (
  like pgmq.q_image_generation,
  archived_at timestamptz not null default now(),
  primary key (msg_id)
);
create function pgmq.send(q text, payload jsonb) returns bigint
language plpgsql set search_path = '' as $$
declare result bigint;
begin
  if q is distinct from 'image_generation' then raise exception 'invalid_queue'; end if;
  insert into pgmq.q_image_generation(message) values (payload) returning msg_id into result;
  perform pg_notify('zimage_generation', '');
  return result;
end;
$$;
create function pgmq.read(q text, visibility integer, quantity integer)
returns setof pgmq.q_image_generation language plpgsql set search_path = '' as $$
begin
  if q is distinct from 'image_generation' or visibility is null or visibility not between 1 and 86400
    or quantity is distinct from 1 then raise exception 'invalid_queue_request'; end if;
  return query
    with picked as (
      select msg_id from pgmq.q_image_generation where vt <= statement_timestamp()
      order by msg_id limit 1 for update skip locked
    )
    update pgmq.q_image_generation m
      set read_ct = m.read_ct + 1, vt = clock_timestamp() + make_interval(secs => visibility)
      from picked p where m.msg_id = p.msg_id returning m.*;
end;
$$;
create function pgmq.archive(q text, id bigint) returns boolean
language plpgsql set search_path = '' as $$
begin
  if q is distinct from 'image_generation' then raise exception 'invalid_queue'; end if;
  with removed as (
    delete from pgmq.q_image_generation where msg_id = id returning *
  ) insert into pgmq.a_image_generation(msg_id,read_ct,enqueued_at,vt,message)
    select msg_id,read_ct,enqueued_at,vt,message from removed;
  return found;
end;
$$;
revoke all on all functions in schema pgmq from public;
