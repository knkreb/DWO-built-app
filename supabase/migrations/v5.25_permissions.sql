-- v5.25 — Roles and Permissions, Slice 2: modules, templates, permission grid
-- See docs/specs/slice-2-modules-templates-grid.md
--
-- RULE FOR EVERY FUTURE MODULE: the migration that adds a module must insert a modules row AND a template_permissions row
-- for every template (new modules default to 'none' for Field Tech unless the spec says otherwise).
--
-- Records who can do what. Enforces NOTHING: profiles.template, get_user_role() and every existing policy are untouched.
-- New tables only. Run in ONE transaction (apply_migration does this). Rollback: v5.25_permissions_rollback.sql
-- Order matters: the label triggers exist before the seed (so seeded rows get a label); the lockout and audit triggers are
-- created AFTER the seed (so the seed is neither refused as "locked" nor logged as 46 audit rows).

-- ── 5.1 Tables ───────────────────────────────────────────────
create table public.modules (
  key          text primary key,
  label        text not null,
  module_group text not null check (module_group in ('screen','feature','admin')),
  sort_order   int  not null,
  description  text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.access_templates (
  key        text primary key,                 -- same values as profiles.template
  label      text not null,
  locked     boolean not null default false,   -- locked templates cannot be edited (Admin)
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table public.template_permissions (
  id           uuid primary key default gen_random_uuid(),   -- id column so audit_row_changes() works
  template_key text not null references public.access_templates(key),
  module_key   text not null references public.modules(key),
  level        text not null check (level in ('none','view','edit')),
  qb_allowed   boolean not null default false,
  created_at   timestamptz not null default now(),
  modified_at  timestamptz not null default now(),
  modified_by  text not null default '',
  label        text not null default '',   -- set by trigger; read by the audit trail
  unique (template_key, module_key)
);

create table public.user_permissions (        -- one row per DIFFERENCE from the template
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id),
  module_key  text not null references public.modules(key),
  level       text check (level in ('none','view','edit')),   -- null = use the template's level
  qb_allowed  boolean,                                         -- null = use the template's flag
  created_at  timestamptz not null default now(),
  modified_at timestamptz not null default now(),
  modified_by text not null default '',
  label       text not null default '',   -- set by trigger; names the user in the audit trail
  unique (profile_id, module_key),
  check (level is not null or qb_allowed is not null)
);

alter table public.modules enable row level security;
alter table public.access_templates enable row level security;
alter table public.template_permissions enable row level security;
alter table public.user_permissions enable row level security;

-- No anonymous access at all (v5.24 closed it everywhere else; these tables never open it)
revoke all on public.modules, public.access_templates, public.template_permissions, public.user_permissions from anon, public;

-- ── 5.2 Rules for the new tables ─────────────────────────────
-- Everyone logged in can read the definitions (the app needs them in slice 3)
create policy modules_select on public.modules for select to authenticated using (true);
create policy access_templates_select on public.access_templates for select to authenticated using (true);
create policy template_permissions_select on public.template_permissions for select to authenticated using (true);
-- Overrides: your own, or everything if admin
create policy user_permissions_select on public.user_permissions for select to authenticated
  using (profile_id in (select id from public.profiles where user_id = auth.uid()) or public.get_user_role() = 'admin');
-- Writes: admin template only, on all four
create policy modules_write on public.modules for all to authenticated
  using (public.get_user_role() = 'admin') with check (public.get_user_role() = 'admin');
create policy access_templates_write on public.access_templates for all to authenticated
  using (public.get_user_role() = 'admin') with check (public.get_user_role() = 'admin');
create policy template_permissions_write on public.template_permissions for all to authenticated
  using (public.get_user_role() = 'admin') with check (public.get_user_role() = 'admin');
create policy user_permissions_write on public.user_permissions for all to authenticated
  using (public.get_user_role() = 'admin') with check (public.get_user_role() = 'admin');

-- ── 5.3 Label triggers (created before the seed) ─────────────
create function public.set_template_permission_label() returns trigger
language plpgsql set search_path = public as $$
begin
  new.label := new.template_key || ' · ' || new.module_key;
  return new;
end $$;

create function public.set_user_permission_label() returns trigger
language plpgsql security definer set search_path = public as $$
declare n text;
begin
  select display_name into n from public.profiles where id = new.profile_id;
  new.label := coalesce(n, '?') || ' · ' || new.module_key;
  return new;
end $$;

create trigger tp_b_label before insert or update on public.template_permissions
  for each row execute function public.set_template_permission_label();
create trigger up_b_label before insert or update on public.user_permissions
  for each row execute function public.set_user_permission_label();

-- ── 5.4 Functions ────────────────────────────────────────────
create function public.perm_rank(l text) returns int
language sql immutable set search_path = public as
  $$ select case l when 'edit' then 2 when 'view' then 1 else 0 end $$;

-- Effective level for the logged-in user. Admin template is always 'edit'.
create function public.my_module_level(p_module text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.id is null then 'none'
    when p.template = 'admin' then 'edit'
    else coalesce(
      (select up.level from public.user_permissions up where up.profile_id = p.id and up.module_key = p_module),
      (select tp.level from public.template_permissions tp where tp.template_key = p.template and tp.module_key = p_module),
      'none')
  end
  from (select 1) x
  left join (select id, template from public.profiles where user_id = auth.uid() and active limit 1) p on true
$$;

create function public.has_module(p_module text, p_min text default 'view') returns boolean
language sql stable security definer set search_path = public as $$
  select public.perm_rank(public.my_module_level(p_module)) >= public.perm_rank(p_min)
$$;

create function public.has_qb(p_module text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p.id is null then false
    when p.template = 'admin' then true
    else coalesce(
      (select up.qb_allowed from public.user_permissions up where up.profile_id = p.id and up.module_key = p_module),
      (select tp.qb_allowed from public.template_permissions tp where tp.template_key = p.template and tp.module_key = p_module),
      false)
  end
  from (select 1) x
  left join (select id, template from public.profiles where user_id = auth.uid() and active limit 1) p on true
$$;

create function public.get_my_permissions() returns table(module_key text, level text, qb_allowed boolean)
language sql stable security definer set search_path = public as $$
  select m.key, public.my_module_level(m.key), public.has_qb(m.key)
  from public.modules m where m.active order by m.sort_order
$$;

revoke execute on function public.perm_rank(text), public.my_module_level(text), public.has_module(text, text),
  public.has_qb(text), public.get_my_permissions() from public, anon;
grant execute on function public.perm_rank(text), public.my_module_level(text), public.has_module(text, text),
  public.has_qb(text), public.get_my_permissions() to authenticated;

-- ── 5.5 Seed: templates and modules ──────────────────────────
insert into public.access_templates (key, label, locked, sort_order) values
  ('admin', 'Admin', true, 1), ('field', 'Field Tech', false, 2);

insert into public.modules (key, label, module_group, sort_order, description) values
  ('daily_dashboard',  'Daily Dashboard',                'screen',  1, 'The dashboard screen. Each widget on it also needs its own module'),
  ('tasks',            'Tasks',                          'screen',  2, 'Tasks screen; tasks, task_assignments, task_steps, task_templates, task_template_steps'),
  ('work_orders',      'Work Orders',                    'screen',  3, 'Work orders, hours entries, parts/line items, dispatch assignments, statuses, flags'),
  ('field_travel_log', 'Field Travel Log',               'screen',  4, 'GPS day review, punches, breaks, schedules'),
  ('end_of_day',       'End of Day',                     'screen',  5, 'End-of-day flow'),
  ('timecard',         'Timecard',                       'screen',  6, 'Timecard screen and weekly submission'),
  ('truck_stock',      'Truck Stock',                    'screen',  7, 'Truck stock screen'),
  ('customers',        'Customers',                      'screen',  8, 'Customers, contacts, contact roles'),
  ('vendors',          'Vendors',                        'screen',  9, 'Vendors, vendor invoices, vendor import/export history'),
  ('sites',            'Sites/Locations',                'screen', 10, 'Sites, site types, geofence and GPS dead-zone settings per site'),
  ('invoicing',        'Customer Invoice Generation',    'screen', 11, 'Invoice generation, invoice runs'),
  ('purchase_orders',  'Customer Purchase Orders',       'screen', 12, 'POs, PO-customer links, change orders, PO status buckets'),
  ('exports',          'Exports',                        'screen', 13, 'Zed Axis export and export history'),
  ('feature_req_bugs', 'Feature Req/Bugs',               'screen', 14, 'The admin bug and feature board (not the Report an Issue button)'),
  ('carryover',        'Carryover',                      'feature', 15, 'Carryover and carryover allocations'),
  ('quoted_billing',   'Quoted Billing',                 'feature', 16, 'Quoted work-order billing, quoted invoices'),
  ('customer_limits',  'Customer Limits and Thresholds', 'feature', 17, 'Customer thresholds and limits'),
  ('wo_nte',           'WO NTE',                         'feature', 18, 'Not-to-exceed limits on work orders'),
  ('wo_capex',         'WO CapEx',                       'feature', 19, 'CapEx on work orders'),
  ('quote_tracking',   'Quote Tracking',                 'feature', 20, 'Tracked quotes and reminders'),
  ('reports',          'Reports',                        'admin',   21, 'Reports screen'),
  ('alerts',           'Alerts',                         'admin',   22, 'Alerts center, bell, Alerts settings tab'),
  ('audit_log',        'Audit Log',                      'admin',   23, 'Audit Log tab');

-- ── 5.6 Seed: template defaults (insert ... select, so a typo cannot leave a module without a row) ──
-- Admin (locked): edit + QuickBooks on all 23
insert into public.template_permissions (template_key, module_key, level, qb_allowed, modified_by)
  select 'admin', m.key, 'edit', true, 'migration v5.25' from public.modules m;

-- Field Tech: 7 edit / 3 view / 13 none; QuickBooks flag off on all 23
insert into public.template_permissions (template_key, module_key, level, qb_allowed, modified_by)
  select 'field', m.key,
    case
      when m.key in ('daily_dashboard','tasks','work_orders','field_travel_log','end_of_day','timecard','truck_stock') then 'edit'
      when m.key in ('customers','sites','wo_nte') then 'view'
      else 'none'
    end,
    false, 'migration v5.25'
  from public.modules m;

-- Assert the seed before anything else is added; any mismatch aborts the whole migration
do $assert$
declare n int;
begin
  select count(*) into n from public.modules;                                           if n <> 23 then raise exception 'seed check: % modules, expected 23', n; end if;
  select count(*) into n from public.access_templates;                                  if n <> 2  then raise exception 'seed check: % templates, expected 2', n; end if;
  select count(*) into n from public.template_permissions;                              if n <> 46 then raise exception 'seed check: % template rows, expected 46', n; end if;
  select count(*) into n from public.template_permissions where template_key='admin' and level='edit' and qb_allowed;
                                                                                        if n <> 23 then raise exception 'seed check: Admin edit+QB rows %, expected 23', n; end if;
  select count(*) into n from public.template_permissions where template_key='field' and level='edit';  if n <> 7  then raise exception 'seed check: Field edit %, expected 7', n; end if;
  select count(*) into n from public.template_permissions where template_key='field' and level='view';  if n <> 3  then raise exception 'seed check: Field view %, expected 3', n; end if;
  select count(*) into n from public.template_permissions where template_key='field' and level='none';  if n <> 13 then raise exception 'seed check: Field none %, expected 13', n; end if;
  select count(*) into n from public.template_permissions where template_key='field' and qb_allowed;    if n <> 0  then raise exception 'seed check: Field QB true on % rows, expected 0', n; end if;
end
$assert$;

-- ── 5.3 Lockout protections (after the seed) ─────────────────
create function public.guard_template_permissions() returns trigger
language plpgsql security definer set search_path = public as $$
declare locked_new boolean := false; locked_old boolean := false;
begin
  if tg_op <> 'DELETE' then
    select coalesce(locked, false) into locked_new from public.access_templates where key = new.template_key;
  end if;
  if tg_op <> 'INSERT' then
    select coalesce(locked, false) into locked_old from public.access_templates where key = old.template_key;
  end if;
  if coalesce(locked_new, false) or coalesce(locked_old, false) then
    raise exception 'The Admin template is locked.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create function public.guard_user_permissions() returns trigger
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  select template into t from public.profiles where id = new.profile_id;
  if t = 'admin' then
    raise exception 'Admin users can''t be restricted.';
  end if;
  return new;
end $$;

create trigger tp_a_guard_locked before insert or update or delete on public.template_permissions
  for each row execute function public.guard_template_permissions();
create trigger up_a_guard_admin before insert or update on public.user_permissions
  for each row execute function public.guard_user_permissions();

-- ── 5.7 Audit ────────────────────────────────────────────────
-- Generic trigger: create + every field change. Read audit_row_changes() in v4.90_audit_deactivate_snapshot.sql: (label_col, work_order_fk_col, excludes).
create trigger audit_template_permissions after insert or update on public.template_permissions
  for each row execute function public.audit_row_changes('label', '', 'id,created_at,modified_at,modified_by,label');
create trigger audit_user_permissions after insert or update on public.user_permissions
  for each row execute function public.audit_row_changes('label', '', 'id,created_at,modified_at,modified_by,label');

-- Deviation from the spec (reported in the CHANGELOG): audit_row_changes() only runs on insert/update, so removing an override
-- ("Use template default") would leave no audit row, but QC 7 requires one. This small trigger writes a 'delete' audit row.
create function public.audit_permission_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (table_name, record_id, action, field_name, old_value, new_value, changed_by, changed_at, context)
  values (tg_table_name, old.id, 'delete', null,
          'level: ' || coalesce(old.level, '(template)') || '; qb_allowed: ' || coalesce(old.qb_allowed::text, '(template)'),
          null, coalesce(auth.email(), old.modified_by, 'system'), now(), old.label);
  return old;
end $$;

create trigger audit_user_permissions_delete after delete on public.user_permissions
  for each row execute function public.audit_permission_delete();
