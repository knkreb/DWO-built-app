-- v5.25.1 rollback: put the 2 line_items back to the values they had before the restore.
-- Source of truth is the backup copy taken by the migration: backup.line_items_20261128.
-- Run only if the restore must be undone. Leaves the backup table and audit rows in place.
do $$
begin
  if to_regclass('backup.line_items_20261128') is null then
    raise exception 'backup.line_items_20261128 not found; cannot roll back';
  end if;
end $$;

update public.line_items li
   set transaction_type = b.transaction_type
  from backup.line_items_20261128 b
 where li.id = b.id
   and li.id in ('ae42bf7e-3f0a-4858-a517-5b99d3482288','dda9e9b8-1276-4a5c-9316-3a7a560d3db6');
