// app-permissions.js — v5.25 — Roles and Permissions, Slice 2: Permissions tab (Settings, admin only, desktop)
// Records who can do what. Enforces NOTHING (slice 3 does that). See docs/specs/slice-2-modules-templates-grid.md
// Depends on: AppState, sb, escHtml, showToast
// Settings renders twice (mobile body and desktop body can both exist at once, the v4.88 Audit Log bug), so this tab uses
// NO element ids: every copy is a .perm-root and every update rewrites all of them. Slice 3 adds its runtime helpers here.

var PermState = { loaded: false, loading: false, modules: [], templates: [], tperms: [], uperms: [], profiles: [], showInactive: false, error: '' };

var PERM_LEVEL_LABEL = { none: '—', view: 'View', edit: 'Edit' };
var PERM_GROUPS = [['screen', 'Screens'], ['feature', 'Features'], ['admin', 'Admin']];

// Admin template and desktop only; on a phone the tab is hidden (desktop job, same as Customer Invoice Generation)
function permTabVisible() {
  return AppState.userRole === 'admin' && AppState.deviceMode === 'desktop';
}

function permEnsureStyle() {
  if (document.querySelector('style[data-perm]')) return;
  var st = document.createElement('style');
  st.setAttribute('data-perm', '1');
  st.textContent =
    '.perm-banner{background:rgba(232,160,32,.18);border:1px solid var(--amber);border-radius:var(--radius);padding:10px 14px;margin-bottom:14px;font-size:13px;font-weight:600}' +
    '.perm-h{font-size:15px;font-weight:700;margin:18px 0 8px}' +
    '.perm-note{font-size:12px;color:var(--text-muted);margin:6px 0}' +
    '.perm-table{width:100%;border-collapse:collapse;font-size:13px}' +
    '.perm-table th,.perm-table td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:left;vertical-align:middle}' +
    '.perm-table .perm-grouprow td{background:var(--bg);font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-secondary)}' +
    '.perm-locked{color:var(--text-muted);background:var(--bg)}' +
    '.perm-qb{margin-left:10px;font-size:12px;white-space:nowrap}' +
    // v5.25.1: the global rule input,select{width:100%;padding:10px 12px} stretched the checkboxes and select; scope them back.
    '.perm-table select{width:auto;min-width:110px}' +
    '.perm-qb{display:inline-flex;align-items:center;gap:4px}' +
    '.perm-qb input[type=checkbox],.perm-note input[type=checkbox]{width:auto;padding:0;margin:0;vertical-align:middle}' +
    '.perm-gridwrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius)}' +
    '.perm-grid{border-collapse:separate;border-spacing:0;font-size:12px}' +
    '.perm-grid th,.perm-grid td{border-bottom:1px solid var(--border);border-right:1px solid var(--border);padding:5px 6px;text-align:center;min-width:74px;background:var(--surface)}' +
    '.perm-grid th{font-weight:600;vertical-align:bottom;white-space:normal}' +
    '.perm-grid .perm-sticky{position:sticky;left:0;z-index:2;text-align:left;min-width:150px;background:var(--surface);font-weight:600}' +
    '.perm-grid .perm-cell{cursor:pointer}' +
    '.perm-grid .perm-cell:hover{outline:2px solid var(--header-bg);outline-offset:-2px}' +
    '.perm-grid .perm-diff{background:rgba(232,160,32,.28)}' +
    '.perm-grid .perm-locked{cursor:default;opacity:.6}' +
    '.perm-grid .perm-locked:hover{outline:none}' +
    '.perm-qbmark{font-size:10px;font-weight:700;color:var(--dq-navy);margin-left:3px}' +
    '.perm-pop{position:fixed;z-index:3000;background:var(--surface);color:var(--text-primary);border:1px solid var(--border);border-radius:var(--radius);box-shadow:0 6px 24px rgba(0,0,0,.25);padding:12px;width:260px;font-size:13px}' +
    '.perm-pop label{display:block;font-size:12px;color:var(--text-secondary);margin:8px 0 3px}' +
    '.perm-pop select{width:100%}' +
    '.perm-difflist{font-size:13px;margin:6px 0 0 18px;padding:0}';
  document.head.appendChild(st);
}

// ── Data ─────────────────────────────────────────────────────
function permLoad() {
  return Promise.all([
    sb.get('modules', '?select=*&order=sort_order'),
    sb.get('access_templates', '?select=*&order=sort_order'),
    sb.get('template_permissions', '?select=*'),
    sb.get('user_permissions', '?select=*'),
    sb.get('profiles', '?select=id,display_name,email,template,active&order=display_name')
  ]).then(function(rs) {
    for (var i = 0; i < rs.length; i++) {
      if (!rs[i].ok || !Array.isArray(rs[i].data)) { PermState.error = 'Could not load permissions.'; return false; }
    }
    PermState.modules = rs[0].data.filter(function(m) { return m.active !== false; });
    PermState.templates = rs[1].data;
    PermState.tperms = rs[2].data;
    PermState.uperms = rs[3].data;
    PermState.profiles = rs[4].data;
    PermState.error = '';
    return true;
  });
}

function permMaps() {
  var tp = {}, up = {};
  PermState.tperms.forEach(function(r) { tp[r.template_key + '|' + r.module_key] = r; });
  PermState.uperms.forEach(function(r) { up[r.profile_id + '|' + r.module_key] = r; });
  return { tp: tp, up: up };
}

function permTemplateLabel(key) {
  var t = PermState.templates.filter(function(x) { return x.key === key; })[0];
  return t ? t.label : key;
}

// Effective access for one user and module (mirrors my_module_level() / has_qb() in the database)
function permEffective(p, mKey, maps) {
  if (p.template === 'admin') return { level: 'edit', qb: true, locked: true, differs: false, tplLevel: 'edit', tplQb: true };
  var tp = maps.tp[p.template + '|' + mKey] || { level: 'none', qb_allowed: false };
  var up = maps.up[p.id + '|' + mKey];
  var level = (up && up.level) ? up.level : tp.level;
  var qb = (up && up.qb_allowed !== null && up.qb_allowed !== undefined) ? up.qb_allowed : tp.qb_allowed;
  return { level: level, qb: !!qb, locked: false, differs: !!up && (level !== tp.level || !!qb !== !!tp.qb_allowed), tplLevel: tp.level, tplQb: !!tp.qb_allowed };
}

function permErrText(r) {
  if (r && r.data && r.data.message) return r.data.message;
  return 'Could not save.';
}

// ── Render ───────────────────────────────────────────────────
function renderPermissionsTab() {
  permEnsureStyle();
  return '<div class="perm-root">' + (PermState.loaded ? permHtml() : '<div class="perm-note">Loading permissions...</div>') + '</div>';
}

function permRenderAll() {
  document.querySelectorAll('.perm-root').forEach(function(el) { el.innerHTML = permHtml(); });
}

function initPermissionsTab() {
  if (PermState.loading) return;
  PermState.loading = true; PermState.loaded = false;
  permRenderAll();
  permLoad().then(function(ok) {
    PermState.loading = false;
    PermState.loaded = ok;
    permRenderAll();
  });
}

function permHtml() {
  if (PermState.error) return '<div class="perm-banner">' + escHtml(PermState.error) + '</div>';
  var maps = permMaps();
  var h = '<div class="perm-banner">Permissions are recorded here but not enforced until v5.26. Nothing below changes what anyone can do yet.</div>';

  // Section A: Templates
  h += '<div class="perm-h">Templates</div>';
  h += '<table class="perm-table"><tr><th>Module</th><th>Admin</th><th>Field Tech</th></tr>';
  PERM_GROUPS.forEach(function(g) {
    var mods = PermState.modules.filter(function(m) { return m.module_group === g[0]; });
    if (!mods.length) return;
    h += '<tr class="perm-grouprow"><td colspan="3">' + g[1] + '</td></tr>';
    mods.forEach(function(m) {
      var f = maps.tp['field|' + m.key] || { level: 'none', qb_allowed: false };
      h += '<tr><td title="' + escHtml(m.description || '') + '">' + escHtml(m.label) + '</td>';
      h += '<td class="perm-locked">Edit &middot; QB &middot; locked</td>';
      h += '<td><select onchange="permSaveTemplate(this,\'field\',\'' + m.key + '\',\'level\')">';
      ['none', 'view', 'edit'].forEach(function(l) {
        h += '<option value="' + l + '"' + (f.level === l ? ' selected' : '') + '>' + (l === 'none' ? 'None' : PERM_LEVEL_LABEL[l]) + '</option>';
      });
      h += '</select><label class="perm-qb"><input type="checkbox"' + (f.qb_allowed ? ' checked' : '') + ' onchange="permSaveTemplate(this,\'field\',\'' + m.key + '\',\'qb\')"> QuickBooks</label></td></tr>';
    });
  });
  h += '</table>';

  // Section B: Users
  var users = PermState.profiles.filter(function(p) { return PermState.showInactive || p.active; });
  h += '<div class="perm-h">Users</div>';
  h += '<label class="perm-note"><input type="checkbox"' + (PermState.showInactive ? ' checked' : '') + ' onchange="permToggleInactive(this.checked)"> Show inactive users</label>';
  h += '<div class="perm-note">Each cell is the user\'s effective access. Highlighted cells differ from the user\'s template. Click a cell to change it. QB = may use QuickBooks features.</div>';
  h += '<div class="perm-gridwrap"><table class="perm-grid"><tr><th class="perm-sticky">User</th>';
  var ordered = [];
  PERM_GROUPS.forEach(function(g) { PermState.modules.filter(function(m) { return m.module_group === g[0]; }).forEach(function(m) { ordered.push(m); }); });
  ordered.forEach(function(m) { h += '<th title="' + escHtml(m.description || '') + '">' + escHtml(m.label) + '</th>'; });
  h += '</tr>';
  var diffs = [], diffUsers = {};
  users.forEach(function(p) {
    h += '<tr><td class="perm-sticky">' + escHtml(p.display_name || p.email) + '<div class="perm-note" style="margin:0;font-weight:400">' + escHtml(permTemplateLabel(p.template)) + (p.active ? '' : ' (inactive)') + '</div></td>';
    ordered.forEach(function(m) {
      var e = permEffective(p, m.key, maps);
      var cls = 'perm-cell' + (e.locked ? ' perm-locked' : '') + (e.differs ? ' perm-diff' : '');
      var txt = PERM_LEVEL_LABEL[e.level] + (e.qb ? '<span class="perm-qbmark">QB</span>' : '');
      h += '<td class="' + cls + '"' + (e.locked ? ' title="Admin users follow the locked Admin template"' : ' onclick="permOpenPop(this,\'' + p.id + '\',\'' + m.key + '\')"') + '>' + txt + '</td>';
      if (e.differs) {
        diffUsers[p.id] = true;
        var parts = [];
        var up = maps.up[p.id + '|' + m.key];
        if (e.level !== e.tplLevel) parts.push(PERM_LEVEL_LABEL[e.tplLevel] + ' → ' + PERM_LEVEL_LABEL[e.level]);
        if (e.qb !== e.tplQb) parts.push('QB ' + (e.tplQb ? 'yes' : 'no') + ' → ' + (e.qb ? 'yes' : 'no'));
        diffs.push(escHtml(p.display_name || p.email) + ' · ' + escHtml(m.label) + ': ' + parts.join(', '));
      }
    });
    h += '</tr>';
  });
  h += '</table></div>';
  var nd = Object.keys(diffUsers).length;
  h += '<div class="perm-note" style="margin-top:10px">' + nd + ' user' + (nd === 1 ? '' : 's') + ' differ' + (nd === 1 ? 's' : '') + ' from their template.</div>';
  if (diffs.length) h += '<ul class="perm-difflist"><li>' + diffs.join('</li><li>') + '</li></ul>';
  h += '<div class="perm-note" style="margin-top:14px">Admin Settings, this screen and the Users block are admin-only for everyone and are not modules.</div>';
  return h;
}

function permToggleInactive(on) {
  PermState.showInactive = !!on;
  permRenderAll();
}

// ── Save: template cells ─────────────────────────────────────
function permSaveTemplate(el, tKey, mKey, field) {
  var row = PermState.tperms.filter(function(r) { return r.template_key === tKey && r.module_key === mKey; })[0];
  if (!row) { showToast('That row is missing. Reload and try again.'); permRenderAll(); return; }
  var body = { modified_at: new Date().toISOString(), modified_by: AppState.userEmail };
  if (field === 'qb') body.qb_allowed = el.checked; else body.level = el.value;
  el.disabled = true;
  sb.patch('template_permissions', row.id, body).then(function(r) {
    if (r.ok && Array.isArray(r.data) && r.data.length) {
      for (var k in r.data[0]) row[k] = r.data[0][k];
      showToast('Saved');
    } else {
      showToast(r.ok ? 'Not saved. You may not have permission.' : permErrText(r));
    }
    permRenderAll(); // a failed save re-renders from the unchanged state, which reverts the control
  });
}

// ── Save: user cells (popover) ───────────────────────────────
function permClosePop() {
  document.querySelectorAll('.perm-pop').forEach(function(p) { p.remove(); });
}

document.addEventListener('click', function(e) {
  var pop = document.querySelector('.perm-pop');
  if (!pop) return;
  if (pop.contains(e.target) || (e.target.closest && e.target.closest('.perm-cell'))) return;
  permClosePop();
});

function permOpenPop(cell, profileId, mKey) {
  permClosePop();
  var maps = permMaps();
  var p = PermState.profiles.filter(function(x) { return x.id === profileId; })[0];
  var m = PermState.modules.filter(function(x) { return x.key === mKey; })[0];
  if (!p || !m) return;
  var up = maps.up[profileId + '|' + mKey];
  var tp = maps.tp[p.template + '|' + mKey] || { level: 'none', qb_allowed: false };
  var lv = (up && up.level) ? up.level : '';
  var qb = (up && up.qb_allowed !== null && up.qb_allowed !== undefined) ? String(up.qb_allowed) : '';
  var pop = document.createElement('div');
  pop.className = 'perm-pop';
  pop.setAttribute('data-profile', profileId);
  pop.setAttribute('data-module', mKey);
  pop.innerHTML =
    '<div style="font-weight:700">' + escHtml(p.display_name || p.email) + ' · ' + escHtml(m.label) + '</div>' +
    '<div class="perm-note">Template default: ' + PERM_LEVEL_LABEL[tp.level] + (tp.qb_allowed ? ', QB yes' : ', QB no') + '</div>' +
    '<label>Level</label><select class="perm-pop-level" onchange="permSaveUser()">' +
      '<option value=""' + (lv === '' ? ' selected' : '') + '>Use template default</option>' +
      '<option value="none"' + (lv === 'none' ? ' selected' : '') + '>None</option>' +
      '<option value="view"' + (lv === 'view' ? ' selected' : '') + '>View</option>' +
      '<option value="edit"' + (lv === 'edit' ? ' selected' : '') + '>Edit</option></select>' +
    '<label>QuickBooks</label><select class="perm-pop-qb" onchange="permSaveUser()">' +
      '<option value=""' + (qb === '' ? ' selected' : '') + '>Use template default</option>' +
      '<option value="true"' + (qb === 'true' ? ' selected' : '') + '>Yes</option>' +
      '<option value="false"' + (qb === 'false' ? ' selected' : '') + '>No</option></select>' +
    '<div style="text-align:right;margin-top:10px"><button class="save-btn secondary" style="min-height:32px;font-size:12px;padding:4px 12px" onclick="permClosePop()">Close</button></div>';
  document.body.appendChild(pop);
  var r = cell.getBoundingClientRect();
  var left = Math.min(r.left, window.innerWidth - 276);
  var top = r.bottom + 4;
  if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 4);
  pop.style.left = Math.max(8, left) + 'px';
  pop.style.top = top + 'px';
}

function permSaveUser() {
  var pop = document.querySelector('.perm-pop');
  if (!pop) return;
  var profileId = pop.getAttribute('data-profile'), mKey = pop.getAttribute('data-module');
  var lvEl = pop.querySelector('.perm-pop-level'), qbEl = pop.querySelector('.perm-pop-qb');
  var lv = lvEl.value === '' ? null : lvEl.value;
  var qb = qbEl.value === '' ? null : (qbEl.value === 'true');
  var up = permMaps().up[profileId + '|' + mKey];
  var req;
  if (lv === null && qb === null) {
    if (!up) return; // nothing to clear
    req = sb.delete('user_permissions', up.id);
  } else if (up) {
    req = sb.patch('user_permissions', up.id, { level: lv, qb_allowed: qb, modified_at: new Date().toISOString(), modified_by: AppState.userEmail });
  } else {
    req = sb.post('user_permissions', { profile_id: profileId, module_key: mKey, level: lv, qb_allowed: qb, modified_by: AppState.userEmail });
  }
  lvEl.disabled = true; qbEl.disabled = true;
  req.then(function(r) {
    lvEl.disabled = false; qbEl.disabled = false;
    if (!(r.ok && (!Array.isArray(r.data) || r.data.length))) {
      showToast(r.ok ? 'Not saved. You may not have permission.' : permErrText(r));
      permClosePop(); permRenderAll();
      return;
    }
    sb.get('user_permissions', '?select=*').then(function(g) {
      if (g.ok && Array.isArray(g.data)) PermState.uperms = g.data;
      showToast('Saved');
      permRenderAll();
    });
  });
}

// ═════════════════════════════════════════════════════════════
// v5.26 — slice 3 runtime (step A). The app hides and read-onlys by these; the database gate arrives in step C.
// ═════════════════════════════════════════════════════════════
var PERM_SCREEN = { morningbrief: 'daily_dashboard', tasks: 'tasks', wo: 'work_orders', dailyreview: 'field_travel_log', reconcile: 'field_travel_log',
  endofday: 'end_of_day', timecard: 'timecard', truckstock: 'truck_stock', customers: 'customers', vendors: 'vendors', locations: 'sites',
  invoicing: 'invoicing', invoices: 'vendors', potracker: 'purchase_orders', exports: 'exports', bugreports: 'feature_req_bugs' };

// Loads AppState.perms once per start. Resolves false only when the call fails and nothing is saved on the device (fail closed).
function permLoadMine() {
  var key = 'dwo_perms_' + ((AppState.session && AppState.session.user && AppState.session.user.id) || '');
  function fromCache() {
    try { var c = JSON.parse(localStorage.getItem(key) || 'null'); if (c) { AppState.perms = c; return true; } } catch (e) {}
    AppState.perms = null;
    return false;
  }
  return sb.req('POST', '/rest/v1/rpc/get_my_permissions', {}).then(function(r) {
    if (!r.ok || !Array.isArray(r.data) || !r.data.length) return fromCache();
    var map = {};
    r.data.forEach(function(x) { map[x.module_key] = { level: x.level, qb: !!x.qb_allowed }; });
    AppState.perms = map;
    try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) {}
    return true;
  }).catch(fromCache);
}

function isAdminTemplate() { return AppState.userRole === 'admin'; }

// can('vendors') or can('vendors','view'); can('vendors','edit'). Unknown module or no permissions loaded = false.
function can(module, need) {
  if (!AppState.userRole) return false;
  if (isAdminTemplate()) return true;
  var p = AppState.perms && AppState.perms[module];
  if (!p) return false;
  return need === 'edit' ? p.level === 'edit' : (p.level === 'view' || p.level === 'edit');
}

function canQB(module) {
  if (!AppState.userRole) return false;
  if (isAdminTemplate()) return true;
  var p = AppState.perms && AppState.perms[module];
  return !!(p && p.qb);
}

// Guard for save and delete actions on a screen the user may only view. Returns true when the action must stop.
function permDeny(module) {
  if (can(module, 'edit')) return false;
  showToast("You don't have permission to do that");
  return true;
}

// Settings stays open to everyone until step E splits it into Admin Settings and My Settings.
function permCanScreen(screen) {
  var m = PERM_SCREEN[screen];
  return !m || can(m, 'view');
}

function permBlockScreen(screen) {
  if (permCanScreen(screen)) return false;
  showToast("You don't have access to that screen");
  return true;
}

// Desktop sidebar and mobile menu. Re-run on every showMainScreen, so a second login on the same device starts clean.
function permApplyNav() {
  document.querySelectorAll('.sidebar-item[id^="sidebar-"]').forEach(function(el) {
    el.style.display = permCanScreen(el.id.slice(8)) ? '' : 'none';
  });
  document.querySelectorAll('.hamburger-item').forEach(function(el) {
    var m = /hamburgerNav\('([a-z]+)'\)/.exec(el.getAttribute('onclick') || '');
    if (m) el.style.display = permCanScreen(m[1]) ? '' : 'none';
  });
  var al = document.getElementById('hamburger-alerts-item');
  if (al) al.style.display = can('alerts') ? '' : 'none';
}

// v5.26.1 — step C. Under row-level security a refused PATCH returns success with zero rows. Treat that as a refusal.
(function() {
  var basePatch = sb.patch;
  sb.patch = function(table, id, body) {
    return basePatch.call(sb, table, id, body).then(function(r) {
      if (!r.ok || !Array.isArray(r.data) || r.data.length) return r;
      // after the caller's own error toast, so this message is the one left on screen
      setTimeout(function(){ showToast("You don't have permission to do that"); }, 0);
      return { ok: false, status: 403, data: { message: "You don't have permission to do that" } };
    });
  };
})();

// Batch status change: update only the rows that saved, and say how many were refused and why.
function permBatchStatus(ids, num) {
  var saved = 0, why = '';
  var promises = ids.map(function(id) {
    return sb.patch('work_orders', id, { status: num, modified_by: AppState.userEmail }).then(function(r) {
      if (!r.ok) { why = (r.data && r.data.message) || why; return; }
      saved++;
      var wo = AppState.workOrders.find(function(w){ return w.id === id; }); if (wo) wo.status = num;
    });
  });
  Promise.all(promises).then(function() {
    clearSelection(); renderDesktopGrid();
    var refused = ids.length - saved;
    setTimeout(function(){ showToast('Status updated for ' + saved + ' WOs' + (refused ? '; ' + refused + ' refused: ' + (why || 'save failed') : '')); }, 10);
  });
}

// Vendor safeguard (spec 4.7): a list that did not load must never blank the stored vendor.
function permKeepVendor(picked, stored) {
  if (picked || !stored || !stored.vendor_id) return picked;
  var listed = (AppState.vendors || []).some(function(v){ return v.id === stored.vendor_id; });
  return listed ? picked : stored.vendor_id;
}
