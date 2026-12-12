-- v5.25.4 rollback: removes the numbering triggers and functions.
-- Nothing is written back: wo_number_next already holds the right next number, so the old app (v5.25.3,
-- main at 7242584) resumes counting from the right place.
-- Order: run this and redeploy v5.25.3 together. While the trigger exists the old app's own numbers are refused.
-- No index is dropped: work_orders_wo_number_key existed before this build.

begin;

drop trigger if exists trg_settings_wo_number_next_guard on public.settings;
drop trigger if exists trg_wo_number_assign on public.work_orders;

drop function if exists public.wo_number_next_guard();
drop function if exists public.wo_number_assign();
drop function if exists public.next_wo_number();

commit;
