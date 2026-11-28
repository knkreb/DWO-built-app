-- v5.25.1 data fix: restore 2 line_items to vendor_bill (flipped to service on 2026-09-29).
-- Spec: docs/specs/v5.25.1-small-fixes.md section B2. No schema change to public tables.
-- Rollback: v5.25.1_restore_vendor_bills_rollback.sql (reads the backup copy below).
-- Permissions note: no new module or screen in this change, so no permissions rows needed.
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

create table backup.line_items_20261128 as
  select * from public.line_items
   where id in ('ae42bf7e-3f0a-4858-a517-5b99d3482288','dda9e9b8-1276-4a5c-9316-3a7a560d3db6');
revoke all on backup.line_items_20261128 from public, anon, authenticated;

do $$
declare n int;
begin
  select count(*) into n from backup.line_items_20261128 where transaction_type = 'service';
  if n <> 2 then raise exception 'expected 2 service rows in backup copy, found %', n; end if;
end $$;

update public.line_items
   set transaction_type = 'vendor_bill'
 where id in ('ae42bf7e-3f0a-4858-a517-5b99d3482288','dda9e9b8-1276-4a5c-9316-3a7a560d3db6')
   and transaction_type = 'service';

do $$
declare n int;
begin
  select count(*) into n from public.line_items
   where id in ('ae42bf7e-3f0a-4858-a517-5b99d3482288','dda9e9b8-1276-4a5c-9316-3a7a560d3db6')
     and transaction_type = 'vendor_bill';
  if n <> 2 then raise exception 'restore failed: % of 2 rows are vendor_bill', n; end if;
end $$;
