-- v5.25.4 before-snapshot, taken 2026-12-12 before the migration (read-only record; nothing here changes data).
--
-- Settings (public.settings):
--   wo_number_prefix = 'P'
--   wo_number_next   = '26488'
-- Work orders: 221 rows, all numbered P + 5 digits, highest P26487, no duplicates.
-- Existing index: work_orders_wo_number_key (unique, btree on wo_number), kept as is.
-- Existing triggers on work_orders: audit_work_orders, trg_wo_capex_check_status, trg_wo_nte_copy_customer,
--   trg_wo_nte_copy_insert, trg_work_orders_modified. On settings: audit_settings, trg_settings_modified.
-- Functions next_wo_number, wo_number_assign, wo_number_next_guard did not exist.
-- work_orders_delete policy: DELETE using (false).
-- Backup: Supabase daily backup ran 3 AM 2026-12-12 (the only safety net; no point-in-time recovery).
--
-- Re-run this query to compare against the live database at any time:
select
  (select value from public.settings where key = 'wo_number_prefix') as prefix,
  (select value from public.settings where key = 'wo_number_next')   as next_number,
  (select count(*) from public.work_orders)                           as work_orders,
  (select max(wo_number) from public.work_orders)                     as highest_number,
  (select count(*) from (select wo_number from public.work_orders group by wo_number having count(*) > 1) d) as duplicates;
