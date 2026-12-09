-- Preserve all installed billing wrappers and the first-read welcome grant.
-- Only bypass initialization after verifying the user and the durable grant.
do $migration$
declare
  definition text := pg_get_functiondef('private.credit_dispatch_before_token(uuid,text,jsonb)'::regprocedure);
  old_guard text := $guard$perform 1 from public.account_profiles where user_id=p_user_id and status='active' for update;
 if not found then raise exception 'unauthorized'; end if;
 perform private.credit_wallet(p_user_id);$guard$;
  new_guard text := $guard$if p_action not in ('wallet','ledger','quote') or not exists(
   select 1 from auth.users u
   join public.account_profiles p on p.user_id=u.id and p.status='active'
   join private.credit_wallets w on w.user_id=u.id
   join private.credit_ledger l on l.user_id=u.id and l.business_key='welcome:v1'
   where u.id=p_user_id and u.email_confirmed_at is not null
     and not coalesce(u.is_anonymous,true) and u.deleted_at is null
 ) then
   perform 1 from public.account_profiles where user_id=p_user_id and status='active' for update;
   if not found then raise exception 'unauthorized'; end if;
   perform private.credit_wallet(p_user_id);
 end if;$guard$;
begin
  if position(old_guard in definition)=0 then raise exception 'unexpected_credit_guard'; end if;
  execute replace(definition,old_guard,new_guard);
end;
$migration$;
