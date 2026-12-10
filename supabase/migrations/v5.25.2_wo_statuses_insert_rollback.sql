-- v5.25.2 rollback — removes the one policy added by v5.25.2_wo_statuses_insert.sql. Statuses added meanwhile stay.
drop policy if exists wo_statuses_admin_insert on public.wo_statuses;
