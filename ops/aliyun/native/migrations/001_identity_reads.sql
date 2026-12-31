-- The API must reject deactivated accounts before opening an authenticated transaction.
grant select(user_id,status) on public.account_profiles to service_role;
grant select on public.commerce_tasks, public.commerce_revisions, public.commerce_run_items,
  public.commerce_runs to service_role;
