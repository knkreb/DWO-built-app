-- Rollback of v5.26 step C. Restores the exact policies from backup.policy_snapshot_v526c. No data is changed.
begin;
drop trigger if exists trg_guard_po_locked_cancel on public.work_orders;
drop function if exists public.guard_po_locked_cancel();
drop trigger if exists trg_site_tagged_alert on public.locations;
drop function if exists public.site_tagged_alert();
drop function if exists public.request_milestone_ready(uuid);
do $$ declare p record; begin
  for p in select tablename, policyname from pg_policies where schemaname='public' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
  for p in select ddl from backup.policy_snapshot_v526c loop execute p.ddl; end loop;
end $$;
commit;
