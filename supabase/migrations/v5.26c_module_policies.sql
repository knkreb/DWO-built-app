-- v5.26 step C: module policies (spec slice-3, 4.2, 4.3, 4.5, 4.7, 4.8)
-- New modules and users rule: no new module or screen, so no modules or permission rows.
-- Rollback: v5.26c_module_policies_rollback.sql
-- Deviation from spec 3: policies are snapshotted in the database (backup.policy_snapshot_v526c), exact DDL, not hand-exported to a file.
begin;

-- 0. Before-snapshot of every public policy, plus data copies
create table backup.policy_snapshot_v526c as
select tablename, policyname,
  format('create policy %I on public.%I as %s for %s to %s%s%s;', policyname, tablename, lower(permissive), lower(cmd),
    array_to_string(array(select quote_ident(r) from unnest(roles) r), ', '),
    case when qual is null then '' else ' using ('||qual||')' end,
    case when with_check is null then '' else ' with check ('||with_check||')' end) as ddl
from pg_policies where schemaname = 'public';

do $$ declare t text; begin
  foreach t in array array['work_orders','hours_entries','line_items','dispatch_assignments','quoted_invoices','locations',
    'day_review','day_breaks','punch_event','tech_schedule','customers','customer_contacts','vendors','vendor_invoices',
    'tasks','task_assignments','bug_reports','export_history','wo_statuses','wo_flags'] loop
    execute format('create table backup.%I as table public.%I', t||'_v526c', t);
  end loop;
end $$;

-- 1. Module tables
create temp table m(tbl text, module text, del boolean) on commit drop;
insert into m values
 ('work_orders','work_orders',false),('hours_entries','work_orders',true),('line_items','work_orders',false),('dispatch_assignments','work_orders',true),
 ('quoted_invoices','quoted_billing',false),('work_order_limits','wo_nte',false),('work_order_capex','wo_capex',false),
 ('day_review','field_travel_log',false),('day_breaks','field_travel_log',false),('punch_event','field_travel_log',false),('tech_schedule','field_travel_log',false),('location_event','field_travel_log',false),
 ('time_entry','timecard',false),('time_block','timecard',false),('week_submission','timecard',false),
 ('tasks','tasks',false),('task_assignments','tasks',false),('task_steps','tasks',false),('task_templates','tasks',false),('task_template_steps','tasks',false),
 ('customers','customers',false),('customer_contacts','customers',false),('customer_contact_roles','customers',false),('contact_role_types','customers',false),
 ('customer_thresholds','customer_limits',false),
 ('vendors','vendors',false),('vendor_invoices','vendors',false),('vendor_import_history','vendors',false),('vendor_export_history','vendors',false),
 ('locations','sites',false),('location_entity_types','sites',false),('invoice_runs','invoicing',false),
 ('purchase_orders','purchase_orders',false),('purchase_order_customers','purchase_orders',false),('po_change_orders','purchase_orders',false),('po_status_bucket','purchase_orders',false),
 ('export_history','exports',false),('carryover','carryover',false),('carryover_allocations','carryover',false),('quote_tracking','quote_tracking',false),
 ('alerts','alerts',false),('audit_log','audit_log',false),('bug_reports','feature_req_bugs',false),('bug_report_statuses','feature_req_bugs',false);

-- Drop old policies on every table being rewritten
do $$ declare p record; begin
  for p in select tablename, policyname from pg_policies where schemaname='public'
    and (tablename in (select tbl from m) or tablename in ('wo_statuses','wo_flags'))
    and not (tablename='audit_log' and policyname='audit_log_insert') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Standard pattern
do $$ declare r record; v text; e text; begin
  for r in select * from m where tbl not in ('alerts','audit_log','bug_reports','bug_report_statuses','location_event','export_history','locations','quoted_invoices','vendors') loop
    v := format('(select public.has_module(%L,''view''))', r.module);
    e := format('(select public.has_module(%L,''edit''))', r.module);
    execute format('create policy %I on public.%I for select to authenticated using (%s)', r.tbl||'_select_mod', r.tbl, v);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)', r.tbl||'_insert_mod', r.tbl, e);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', r.tbl||'_update_mod', r.tbl, e, e);
    if r.del then execute format('create policy %I on public.%I for delete to authenticated using (%s)', r.tbl||'_delete_mod', r.tbl, e); end if;
  end loop;
end $$;

-- Exceptions
create policy quoted_invoices_select_mod on public.quoted_invoices for select to authenticated using ((select public.has_module('quoted_billing','view')) or (select public.has_module('work_orders','view')));
create policy quoted_invoices_insert_mod on public.quoted_invoices for insert to authenticated with check ((select public.has_module('quoted_billing','edit')));
create policy quoted_invoices_update_mod on public.quoted_invoices for update to authenticated using ((select public.has_module('quoted_billing','edit'))) with check ((select public.has_module('quoted_billing','edit')));

create policy vendors_select_mod on public.vendors for select to authenticated using ((select public.has_module('vendors','view')) or (select public.has_module('work_orders','view')));
create policy vendors_insert_mod on public.vendors for insert to authenticated with check ((select public.has_module('vendors','edit')));
create policy vendors_update_mod on public.vendors for update to authenticated using ((select public.has_module('vendors','edit'))) with check ((select public.has_module('vendors','edit')));

create policy locations_select_mod on public.locations for select to authenticated using ((select public.has_module('sites','view')));
create policy locations_insert_mod on public.locations for insert to authenticated with check ((select public.has_module('sites','edit')) or (select public.has_module('field_travel_log','edit')));
create policy locations_update_mod on public.locations for update to authenticated using ((select public.has_module('sites','edit'))) with check ((select public.has_module('sites','edit')));

create policy location_event_select_mod on public.location_event for select to authenticated using ((select public.has_module('field_travel_log','view')));
create policy location_event_update_mod on public.location_event for update to authenticated using ((select public.has_module('field_travel_log','edit'))) with check ((select public.has_module('field_travel_log','edit')));

create policy export_history_select_mod on public.export_history for select to authenticated using ((select public.has_module('exports','view')));
create policy export_history_insert_mod on public.export_history for insert to authenticated with check ((select public.has_module('exports','edit')) and (select public.has_qb('exports')));
create policy export_history_update_mod on public.export_history for update to authenticated using ((select public.has_module('exports','edit'))) with check ((select public.has_module('exports','edit')));

create policy alerts_select_mod on public.alerts for select to authenticated using ((select public.has_module('alerts','view')));
create policy alerts_update_mod on public.alerts for update to authenticated using ((select public.has_module('alerts','edit')));
create policy audit_log_select_mod on public.audit_log for select to authenticated using ((select public.has_module('audit_log','view')));

create policy bug_reports_select_mod on public.bug_reports for select to authenticated using (
  (select public.has_module('feature_req_bugs','view'))
  or tech_id = (select technician_id from public.profiles where user_id = auth.uid() and active)
  or modified_by = auth.email());
create policy bug_reports_insert_mod on public.bug_reports for insert to authenticated with check ((select public.get_user_role()) is not null);
create policy bug_reports_update_mod on public.bug_reports for update to authenticated using ((select public.has_module('feature_req_bugs','edit'))) with check ((select public.has_module('feature_req_bugs','edit')));
create policy bug_reports_delete_mod on public.bug_reports for delete to authenticated using ((select public.has_module('feature_req_bugs','edit')));
create policy bug_report_statuses_select_mod on public.bug_report_statuses for select to authenticated using ((select public.get_user_role()) is not null);
create policy bug_report_statuses_insert_mod on public.bug_report_statuses for insert to authenticated with check ((select public.has_module('feature_req_bugs','edit')));
create policy bug_report_statuses_update_mod on public.bug_report_statuses for update to authenticated using ((select public.has_module('feature_req_bugs','edit')));

-- Reference tables: everyone reads, admin writes
create policy wo_statuses_select_mod on public.wo_statuses for select to authenticated using ((select public.get_user_role()) is not null);
create policy wo_statuses_insert_mod on public.wo_statuses for insert to authenticated with check ((select public.get_user_role()) = 'admin');
create policy wo_statuses_update_mod on public.wo_statuses for update to authenticated using ((select public.get_user_role()) = 'admin');
create policy wo_flags_select_mod on public.wo_flags for select to authenticated using ((select public.get_user_role()) is not null);
create policy wo_flags_update_mod on public.wo_flags for update to authenticated using ((select public.get_user_role()) = 'admin');

-- 2. Alert when a non-admin tags a new site (4.5 item 1)
create function public.site_tagged_alert() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$
declare who text;
begin
  if auth.uid() is not null and coalesce(public.get_user_role(),'') <> 'admin' then
    select display_name into who from public.profiles where user_id = auth.uid();
    insert into public.alerts (alert_type, severity, subject_table, subject_id, message, created_by)
    values ('site_tagged_for_review','info','locations', new.id,
      coalesce(who,'A technician')||' tagged a new site: '||new.name||'. Review it.', coalesce(auth.email(),'system'));
  end if;
  return new;
end $f$;
revoke execute on function public.site_tagged_alert() from public, anon, authenticated;
create trigger trg_site_tagged_alert after insert on public.locations for each row execute function public.site_tagged_alert();

-- 3. Technician "Request ready" (4.5 item 6)
create function public.request_milestone_ready(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  if not public.has_module('work_orders','view') then raise exception 'You don''t have permission to do that'; end if;
  update public.quoted_invoices set ready_requested_by = auth.email(), ready_requested_at = now(), modified_by = auth.email()
   where id = p_id and status = 'pending' and active;
  return found;
end $f$;
revoke execute on function public.request_milestone_ready(uuid) from public, anon;
grant execute on function public.request_milestone_ready(uuid) to authenticated;

-- 4. PO lock in the database (4.8)
create function public.guard_po_locked_cancel() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  if new.status is distinct from old.status
     and exists (select 1 from public.wo_statuses s where s.num = new.status and s.category = 'cancelled')
     and exists (select 1 from public.purchase_orders p where p.active and p.locked and p.locked_work_order_id = new.id)
  then raise exception 'Locked to a PO — untie the PO before cancelling'; end if;
  return new;
end $f$;
revoke execute on function public.guard_po_locked_cancel() from public, anon, authenticated;
create trigger trg_guard_po_locked_cancel before update of status on public.work_orders for each row execute function public.guard_po_locked_cancel();

commit;
