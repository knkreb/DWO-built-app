-- v5.25.4 Work order numbering in the database
-- Spec: docs/specs/v5.25.4-wo-numbering.md
-- New modules and users rule: this build adds no module and no screen, so no modules or permission rows are needed.
-- Apply immediately before deploying v5.25.4 (the old app sends its own numbers and bumps the counter itself).
-- Rollback: supabase/migrations/v5.25.4_wo_numbering_rollback.sql
--
-- Design: the existing settings row wo_number_next is the counter and always holds the NEXT number to issue.
-- The numbering and the work order insert share one transaction, so a failed save undoes its number (no gaps).
-- No new table and no new index: work_orders_wo_number_key (unique on wo_number) already exists.

begin;

-- 1. Issue the next number: add one to the counter and return prefix + the number read.
--    The update locks the settings row until the surrounding save finishes, so two saves take turns.
create or replace function public.next_wo_number()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_num    bigint;
  v_prefix text;
begin
  update public.settings
     set value = (value::bigint + 1)::text
   where key = 'wo_number_next'
  returning value::bigint - 1 into v_num;

  if v_num is null then
    raise exception 'The wo_number_next setting is missing; cannot issue a work order number';
  end if;

  select value into v_prefix from public.settings where key = 'wo_number_prefix';
  return coalesce(nullif(v_prefix, ''), 'P') || v_num::text;
end;
$fn$;

-- Nobody can burn numbers by calling the function directly; only the insert trigger uses it.
revoke all on function public.next_wo_number() from public, anon, authenticated;

-- 2. Before insert on work_orders: fill an empty number, or vet a supplied one (spreadsheet import).
create or replace function public.wo_number_assign()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_digits text;
  v_next   bigint;
begin
  if new.wo_number is null or btrim(new.wo_number) = '' then
    new.wo_number := public.next_wo_number();
    return new;
  end if;

  new.wo_number := btrim(new.wo_number);
  v_digits := substring(new.wo_number from '(\d+)$');
  if new.wo_number !~ '^\D*\d+$' or length(v_digits) > 15 then
    raise exception 'Work order number "%" is not in the expected format (prefix plus digits)', new.wo_number
      using errcode = '23514';
  end if;

  if exists (select 1 from public.work_orders where wo_number = new.wo_number) then
    raise exception 'Work order number % is already in use', new.wo_number
      using errcode = '23505';
  end if;

  select value::bigint into v_next from public.settings where key = 'wo_number_next';
  if v_next is not null and v_digits::bigint >= v_next then
    raise exception 'Work order number % is above the highest number issued (next number is %)', new.wo_number, v_next
      using errcode = '23514';
  end if;

  return new;
end;
$fn$;

revoke all on function public.wo_number_assign() from public, anon, authenticated;

drop trigger if exists trg_wo_number_assign on public.work_orders;
create trigger trg_wo_number_assign
  before insert on public.work_orders
  for each row execute function public.wo_number_assign();

-- 3. Before insert or update on the settings row wo_number_next: it can never be set to a number already in use.
create or replace function public.wo_number_next_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_max bigint;
begin
  if tg_op = 'UPDATE' and new.value is not distinct from old.value then
    return new;
  end if;

  if new.value is null or new.value !~ '^\d{1,15}$' then
    raise exception 'Next WO Number must be a whole number' using errcode = '23514';
  end if;

  select max(substring(wo_number from '(\d+)$')::bigint)
    into v_max
    from public.work_orders
   where wo_number ~ '^\D*\d{1,15}$';

  if v_max is not null and new.value::bigint <= v_max then
    raise exception 'Next WO Number must be higher than %, the highest work order number in use', v_max
      using errcode = '23514';
  end if;

  return new;
end;
$fn$;

revoke all on function public.wo_number_next_guard() from public, anon, authenticated;

drop trigger if exists trg_settings_wo_number_next_guard on public.settings;
create trigger trg_settings_wo_number_next_guard
  before insert or update on public.settings
  for each row
  when (new.key = 'wo_number_next')
  execute function public.wo_number_next_guard();

commit;
