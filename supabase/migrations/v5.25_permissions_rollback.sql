-- v5.25 permissions ROLLBACK. Undoes supabase/migrations/v5.25_permissions.sql.
-- What it does, in one transaction: drops the audit, lockout and label triggers, then the four tables in reverse order
-- (user_permissions, template_permissions, access_templates, modules), then the functions the migration created.
-- Nothing existing references these objects, so the undo is clean. Cost: any permission settings entered after go-live are lost.
-- It does NOT touch audit_row_changes() or any existing table, and it leaves the audit_log rows the slice wrote (history stays).
-- Written and syntax-checked before the migration ran.
begin;

drop trigger if exists audit_user_permissions_delete on public.user_permissions;
drop trigger if exists audit_user_permissions on public.user_permissions;
drop trigger if exists audit_template_permissions on public.template_permissions;
drop trigger if exists up_a_guard_admin on public.user_permissions;
drop trigger if exists up_b_label on public.user_permissions;
drop trigger if exists tp_a_guard_locked on public.template_permissions;
drop trigger if exists tp_b_label on public.template_permissions;

drop table if exists public.user_permissions;
drop table if exists public.template_permissions;
drop table if exists public.access_templates;
drop table if exists public.modules;

drop function if exists public.get_my_permissions();
drop function if exists public.has_qb(text);
drop function if exists public.has_module(text, text);
drop function if exists public.my_module_level(text);
drop function if exists public.perm_rank(text);
drop function if exists public.audit_permission_delete();
drop function if exists public.guard_user_permissions();
drop function if exists public.guard_template_permissions();
drop function if exists public.set_user_permission_label();
drop function if exists public.set_template_permission_label();

commit;
