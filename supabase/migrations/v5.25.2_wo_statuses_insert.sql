-- v5.25.2 — wo_statuses: allow admins to add a status (Settings > Work order statuses).
-- No new module or screen, so no modules/permission rows are needed (new modules and users rule).
-- Cause: wo_statuses has RLS with SELECT and UPDATE policies but no INSERT policy, so saveNewStatus() was always refused.
-- Policies on wo_statuses before this change (exported 2026-12-10):
--   "Allow authenticated read"   FOR SELECT TO authenticated USING ((SELECT get_user_role()) IS NOT NULL)
--   "Allow authenticated update" FOR UPDATE TO authenticated USING ((SELECT get_user_role()) IS NOT NULL)
-- Rollback: v5.25.2_wo_statuses_insert_rollback.sql
create policy wo_statuses_admin_insert on public.wo_statuses
  for insert to authenticated
  with check (get_user_role() = 'admin');
