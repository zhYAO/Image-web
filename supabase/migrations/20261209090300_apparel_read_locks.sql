-- Read-only apparel views keep shared row locks for ownership/deletion consistency.
-- The ordinary commerce list/get handlers reconcile state and still require their write locks.
do $migration$
declare
  definition text := pg_get_functiondef('public.apparel_dispatch(uuid,text,uuid,jsonb,text,uuid)'::regprocedure);
  original text;
  updated text;
begin
  foreach original in array array[
    $sql$perform pg_advisory_xact_lock(hashtextextended('apparel-account:'||p_user_id,0));$sql$,
    $sql$perform 1 from public.sessions s where s.id=sid and s.user_id=p_user_id and s.status='active' for update;$sql$,
    $sql$select * into task from public.commerce_tasks t where t.id=p_task_id and t.user_id=p_user_id for update;$sql$
  ] loop
    if position(original in definition)=0 then raise exception 'unexpected_apparel_lock'; end if;
    updated := case when original like 'perform pg_advisory%' then
      'if p_operation not in (''list'',''get'') then '||original||' end if;'
    else
      'if p_operation in (''list'',''get'') then '||replace(original,'for update','for share')||' else '||original||' end if;'
    end;
    -- FOUND from the selected branch is preserved across END IF.
    definition := replace(definition,original,updated);
  end loop;
  execute definition;
end;
$migration$;
