// ── Timezone-aware "today" (v5.06, bug 17) ───────────────────
// Returns today's date (YYYY-MM-DD) in the Settings timezone. Replaces
// new Date().toISOString().slice(0,10), which is the UTC date and flips
// to tomorrow at 8 PM Eastern (7 PM in winter).
function tzTodayStr() {
  var tz = (typeof AppState !== 'undefined' && AppState.settings && AppState.settings.timezone) || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (e) {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}

// app-morning-brief.js — Morning Brief + End of Day module
// Extracted from app-core.js during v4.38 modularization
// Depends on: AppState, MDRState, sb, escHtml, showToast, pushScreen,
//             isProcessedStatus, mdrUpsertDayReview, mdrClockIn,
//             initMobileDailyReview, openWODetail, drFormatTime

var _eodShowAll = false;
var _eodLastRenderData = null;

function mbGoToFTLDate(dateStr) {
  // Navigate desktop FTL to a specific historical date
  var monday = new Date(dateStr + 'T12:00:00');
  var day = monday.getDay();
  var diff = day === 0 ? -6 : 1 - day;
  monday.setDate(monday.getDate() + diff);
  DRState.weekStart = monday;
  DRState.selectedDate = dateStr;
  localStorage.setItem('dwo_ftl_week_start', dateStr.substring(0,4) + '-' + String(monday.getMonth()+1).padStart(2,'0') + '-' + String(monday.getDate()).padStart(2,'0'));
  desktopNav('dailyreview');
}

/* MOVED TO app-users.js — v4.88 — 2026-09-27 — replaced by profile.technician_id (real login identity, no more email-guessing)
function resolveUserTechId() {
  if (!AppState.technicians || !AppState.userEmail) return;
  var emailPrefix = AppState.userEmail.split('@')[0].toLowerCase();
  var match = AppState.technicians.find(function(t) {
    return t.name && t.name.toLowerCase().indexOf(emailPrefix) >= 0;
  }) || AppState.technicians.find(function(t) {
    return t.email && t.email.toLowerCase() === AppState.userEmail.toLowerCase();
  });
  AppState.userTechId = match ? match.id : (AppState.technicians[0] ? AppState.technicians[0].id : null);
  // Keep MDRState.tech in sync
  if (AppState.userTechId) MDRState.tech = AppState.userTechId;
}
*/

// ── Morning Brief — Mobile ────────────────────────────────────
function initMorningBrief() {
  var shell = document.getElementById('morning-brief-shell');
  if (!shell) return;
  shell.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted)">Loading...</div>';
  if (typeof loadAlerts === 'function') loadAlerts();
  var today = tzTodayStr();
  var tech = AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  var ownTech = AppState.userTechId || null; // v5.26.2: greeting, punch card and payroll alert never borrow another technician

  Promise.all([
    sb.get('dispatch_assignments', '?tech_id=eq.' + tech + '&scheduled_date=eq.' + today + '&order=sort_order.asc&select=*,work_orders(wo_number,title,status,form_mode,customers(name,display_name))'),
    sb.get('tasks', '?task_type=eq.date&scheduled_date=eq.' + today + '&status=neq.completed&select=*,task_assignments(tech_id)'),
    sb.get('tasks', '?task_type=eq.location&status=neq.completed&select=*,task_assignments(tech_id),locations(name)'),
    sb.get('location_event', '?tid=eq.' + (AppState.traccarId || 'KM') + '&timestamp=gte.' + tzDayStartUTC(today) + '&timestamp=lt.' + tzNextDayStartUTC(today) + '&order=timestamp.asc&limit=1&select=timestamp,lat,lng'),
    ownTech ? sb.get('day_review', '?tech_id=eq.' + ownTech + '&review_date=eq.' + today + '&select=*&limit=1') : Promise.resolve({ ok: false, data: [] }),
    // v5.21 — missing clock-outs, same query as the desktop Daily Dashboard (line ~243). A technician sees only
    // their own days; an admin sees every technician's.
    (AppState.userRole === 'admin' || ownTech)
      ? sb.get('day_review', '?clock_in=not.is.null&clock_out=is.null&review_date=lt.' + today + (AppState.userRole === 'admin' ? '' : '&tech_id=eq.' + ownTech) + '&select=id,tech_id,review_date,clock_in&order=review_date.desc&limit=20')
      : Promise.resolve({ ok: false, data: [] })
  ]).then(function(results) {
    var dispatches  = (results[0].ok ? results[0].data : []) || [];
    var dateTasks   = (results[1].ok ? results[1].data : []) || [];
    var locTasks    = (results[2].ok ? results[2].data : []) || [];
    var firstPing   = results[3].ok && results[3].data && results[3].data.length ? results[3].data[0] : null;
    var todayReview = (results[4].ok && results[4].data && results[4].data.length) ? results[4].data[0] : null;
    var missingClockOut = (results[5].ok ? results[5].data : []) || [];
    // Keep MDRState in sync so FTL and punch-out buttons work correctly
    if (todayReview) MDRState.currentDayReview = todayReview;
    var clockedIn = todayReview && todayReview.clock_in;
    renderMorningBrief(shell, dispatches, dateTasks, locTasks, clockedIn, firstPing, today, tech, todayReview, missingClockOut);
  }).catch(function() {
    var fallbackReview = ownTech ? (MDRState.currentDayReview || null) : null;
    renderMorningBrief(shell, [], [], [], fallbackReview && fallbackReview.clock_in, null, today, tech, fallbackReview, []);
  });
}

// v5.21 — "Fix in FTL" from the phone Missing Clock-out banner. Opens that day in the mobile FTL for that
// technician, where the past-day Clock out button is. initMobileDailyReview() resets MDRState.tech to the
// logged-in user, so the state is set here and the log rendered once (calling the init and then switching
// technician would start two loads that can finish out of order).
function mbFixPunchMobile(techId, dateStr) {
  MDRState.tech = techId || AppState.userTechId || MDRState.tech;
  MDRState.selectedDate = dateStr;
  MDRState.weekStart = drGetMonday(new Date(dateStr + 'T12:00:00'));
  MDRState.view = 'day';
  MDRState.locations = (typeof LocState !== 'undefined' && LocState.locations && LocState.locations.length) ? LocState.locations : [];
  mdrRender();
  pushScreen('screen-mobile-dailyreview', 'Field Travel Log');
}

function renderMorningBrief(shell, dispatches, dateTasks, locTasks, clockedIn, firstPing, today, tech, todayReview, missingClockOut) {
  var now = new Date();
  var greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';
  var techName = '';
  var ownTech = AppState.userTechId || null; // v5.26.2
  var own = ownTech && (AppState.technicians || []).find(function(t){ return t.id === ownTech; });
  if (own) techName = ', ' + own.name.split(' ')[0];
  else if (AppState.profile && AppState.profile.display_name) techName = ', ' + escHtml(AppState.profile.display_name);
  var dateStr = now.toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric'});
  var html = '<div style="padding:16px">';

  // Header
  html += '<div style="margin-bottom:16px">';
  html += '<div style="font-size:20px;font-weight:700;color:var(--text-primary)">' + greeting + techName + '</div>';
  html += '<div style="font-size:13px;color:var(--text-secondary);margin-top:2px">' + dateStr + '</div>';
  html += '</div>';

  // Punch In / Out / Break banner \u2014 driven from fresh Supabase data (todayReview)
  var review = todayReview || MDRState.currentDayReview;
  if (!ownTech) {
    // v5.26.2: no technician record, no punch card
  } else if (!clockedIn) {
    html += '<div style="background:#fef3c7;border:1px solid #b45309;border-radius:var(--radius);padding:12px 14px;margin-bottom:16px">';
    html += '<div style="font-size:13px;font-weight:600;color:#b45309;margin-bottom:6px">&#9888; You haven&#39;t clocked in yet</div>';
    if (firstPing) {
      var pingTime = new Date(firstPing.timestamp);
      var pingStr = pingTime.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
      html += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">GPS shows activity starting at ' + pingStr + ' \u2014 use that as your clock-in time?</div>';
      html += '<div style="display:flex;gap:8px">';
      html += '<button data-suggested-ts="' + firstPing.timestamp + '" class="mb-clock-suggested" style="flex:1;padding:8px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:13px;font-weight:600;cursor:pointer">Clock in at ' + pingStr + '</button>';
      html += '<button onclick="mdrClockIn()" style="flex:1;padding:8px;border:1px solid var(--border);border-radius:var(--radius);font-size:13px;cursor:pointer;background:var(--surface)">Choose time</button>';
      html += '</div>';
    } else {
      html += '<button onclick="mdrClockIn()" style="width:100%;padding:8px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:13px;font-weight:600;cursor:pointer">Clock In</button>';
    }
    html += '</div>';
  } else {
    if (review && !review.clock_out) {
      var ciTimeStr = review.clock_in ? new Date(review.clock_in).toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit', hour12:true}) : '';
      html += '<div style="background:var(--surface);border:1px solid #27ae60;border-radius:var(--radius);padding:10px 12px;margin-bottom:16px">';
      html += '<div style="font-size:12px;color:#27ae60;font-weight:600;margin-bottom:8px">&#9679; Clocked in' + (ciTimeStr ? ' since ' + ciTimeStr : '') + '</div>';
      html += '<div style="display:flex;gap:8px">';
      html += '<button onclick="dashAddBreak()" style="flex:1;padding:7px;border:1px solid var(--border);border-radius:var(--radius);font-size:12px;cursor:pointer;background:var(--bg)">Add Break</button>';
      html += '<button onclick="dashClockOut()" style="flex:1;padding:7px;background:#a32d2d;color:#fff;border:none;border-radius:var(--radius);font-size:12px;font-weight:600;cursor:pointer">Punch Out</button>';
      html += '</div>';
      html += '</div>';
    }
  }

  // v5.21 — Payroll alert, Missing Clock-out (same orange box as the desktop Daily Dashboard), under the punch card
  missingClockOut = missingClockOut || [];
  if (missingClockOut.length) {
    var _mbTechs = AppState.allTechnicians || AppState.technicians || [];
    html += '<div style="background:#fff0e6;border:1.5px solid #e67e22;border-radius:var(--radius);padding:12px 14px;margin-bottom:16px">';
    html += '<div style="font-size:13px;font-weight:700;color:#c0392b;margin-bottom:6px">&#9888; Payroll Alert &mdash; Missing Clock-out</div>';
    html += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px">' + missingClockOut.length + ' day' + (missingClockOut.length === 1 ? '' : 's') + ' clocked in with no clock-out recorded:</div>';
    missingClockOut.forEach(function(r) {
      var mbT = _mbTechs.find(function(t){ return t.id === r.tech_id; });
      var mbName = mbT ? mbT.name : 'Unknown tech';
      var mbIn = r.clock_in ? new Date(r.clock_in).toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit', hour12:true}) : '';
      html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-top:0.5px solid #e67e2244">';
      html += '<span style="font-size:12px"><strong>' + escHtml(r.review_date) + '</strong> &mdash; ' + escHtml(mbName) + ' (in: ' + escHtml(mbIn) + ')</span>';
      html += '<a href="#" data-mb-tech="' + escHtml(r.tech_id) + '" data-mb-date="' + escHtml(r.review_date) + '" onclick="mbFixPunchMobile(this.getAttribute(\'data-mb-tech\'), this.getAttribute(\'data-mb-date\'));return false" style="font-size:12px;color:#c0392b;text-decoration:underline;white-space:nowrap">Fix in FTL</a>';
      html += '</div>';
    });
    html += '</div>';
  }

  // Today's jobs
  html += '<div style="margin-bottom:16px">';
  html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">';
  html += '<div style="font-size:14px;font-weight:700;color:var(--text-primary)">Today&#39;s Jobs</div>';
  html += '<button onclick="mbAddDispatch()" style="font-size:12px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">+ Add job</button>';
  html += '</div>';

  if (!dispatches.length) {
    html += '<div style="font-size:13px;color:var(--text-muted);padding:12px;border:1px dashed var(--border);border-radius:var(--radius);text-align:center">No jobs assigned for today</div>';
  } else {
    dispatches.forEach(function(d, i) {
      var wo = d.work_orders || {};
      var isQuoted = wo.form_mode === 'quoted';
      var custName = wo.customers ? (wo.customers.display_name || wo.customers.name || '') : '';
      if (!custName) {
        var c = AppState.customers && AppState.customers.find(function(c){ return c.id === (wo.customer_id || d.customer_id); });
        if (c) custName = c.display_name || c.name || '';
      }
      var borderColor = isQuoted ? '#b45309' : '#1a3a5c';
      var quotedBadge = isQuoted ? '<span style="font-size:10px;background:#fef3c7;color:#b45309;border:1px solid #b45309;border-radius:3px;padding:1px 5px">QUOTED</span>' : '';
      var upBtn = i > 0 ? '<button class="mb-move-btn" data-id="' + d.id + '" data-dir="up" style="font-size:11px;padding:2px 8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">&#8593;</button>' : '';
      var dnBtn = i < dispatches.length - 1 ? '<button class="mb-move-btn" data-id="' + d.id + '" data-dir="down" style="font-size:11px;padding:2px 8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">&#8595;</button>' : '';
      var notesHtml = d.notes ? '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;font-style:italic">' + escHtml(d.notes) + '</div>' : '';
      html += '<div class="mb-dispatch-card" data-wo-id="' + d.work_order_id + '" data-dispatch-id="' + d.id + '" style="background:var(--surface);border:1px solid var(--border);border-left:4px solid ' + borderColor + ';border-radius:0 var(--radius) var(--radius) 0;padding:10px 12px;margin-bottom:6px;cursor:pointer">';
      html += '<div style="display:flex;align-items:center;justify-content:space-between">';
      html += '<div style="font-size:13px;font-weight:600;color:var(--text-primary)">' + escHtml(wo.wo_number || '') + ' &#8212; ' + escHtml(wo.title || '') + (typeof woNteBadgeSlot === 'function' ? woNteBadgeSlot(d.work_order_id, isQuoted) : '') + '</div>'; /* v5.11: NTE badge slot (admin) */
      html += '<div style="display:flex;gap:4px;align-items:center">' + quotedBadge;
      html += '<button class="mb-remove-btn" data-id="' + d.id + '" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:16px;padding:0 2px">&times;</button>';
      html += '</div></div>';
      html += '<div style="font-size:12px;color:var(--text-secondary);margin-top:2px">' + escHtml(custName) + '</div>';
      html += notesHtml;
      html += '<div style="display:flex;gap:6px;margin-top:6px">' + upBtn + dnBtn + '</div>';
      html += '</div>';
    });
  }
  html += '</div>';

  // Tasks — container populated by tasksRenderSection in app-tasks.js
  html += '<div id="mb-tasks-shell" style="margin-bottom:16px"></div>';

  // Bug reports — admin only, loaded after render
  if (can('feature_req_bugs')) {
    html += '<div id="mb-bug-reports-shell" style="margin-bottom:16px"></div>';
  }

  html += '</div>';
  shell.innerHTML = html;
  if (typeof woNteBadgesFill === 'function') woNteBadgesFill(shell); // v5.11: NTE badges on today's job rows (admin)

  // Event delegation for dispatch section
  shell.addEventListener('click', function(e) {
    var suggested = e.target.closest('.mb-clock-suggested');
    if (suggested) { e.stopPropagation(); mdrClockInFromSuggested(suggested.dataset.suggestedTs); return; }
    var removeBtn = e.target.closest('.mb-remove-btn');
    if (removeBtn) { e.stopPropagation(); mbRemoveDispatch(removeBtn.dataset.id); return; }
    var moveBtn = e.target.closest('.mb-move-btn');
    if (moveBtn) { e.stopPropagation(); mbMoveDispatch(moveBtn.dataset.id, moveBtn.dataset.dir); return; }
    var card = e.target.closest('.mb-dispatch-card');
    if (card) { openWODetail(card.dataset.woId); return; }
  });

  // Populate tasks section via app-tasks.js
  var taskShell = document.getElementById('mb-tasks-shell');
  if (taskShell && typeof tasksRenderSection === 'function') {
    tasksRenderSection(taskShell, dateTasks, locTasks, tech, true);
  }

  // Populate bug reports section (admin only)
  if (can('feature_req_bugs') && typeof loadBugReports === 'function') {
    loadBugReports('mb-bug-reports-shell', 'dashboard');
  }
}

// ── Dashboard section card helpers ───────────────────────────
function mbSectionCardStart(sectionId, title, badge, actionsHtml) {
  var expanded = false;
  try { expanded = localStorage.getItem('dwo_mb_sec_' + sectionId) === '1'; } catch(e) {}
  var h = '<div style="border:1px solid var(--border);border-radius:var(--radius);margin-bottom:20px;overflow:hidden">';
  h += '<div onclick="mbToggleSection(\'' + sectionId + '\')" style="display:flex;align-items:center;gap:8px;padding:10px 14px;background:var(--surface);cursor:pointer;user-select:none;border-bottom:1px solid var(--border)">';
  h += '<span style="font-size:14px;font-weight:700">' + title + '</span>';
  h += '<span style="font-size:11px;padding:1px 8px;background:var(--bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted)">' + badge + '</span>';
  h += '<div style="flex:1"></div>';
  if (actionsHtml) h += actionsHtml;
  h += '<span id="mb-chevron-' + sectionId + '" style="font-size:11px;color:var(--text-muted);margin-left:8px;display:inline-block;transition:transform 0.15s' + (expanded ? ';transform:rotate(180deg)' : '') + '">&#9662;</span>';
  h += '</div>';
  h += '<div id="mb-sec-' + sectionId + '" data-expanded="' + (expanded ? '1' : '0') + '" style="' + (expanded ? '' : 'max-height:280px;overflow-y:auto;') + 'padding:12px 14px">';
  return h;
}

function mbSectionCardEnd() { return '</div></div>'; }

function mbToggleSection(id) {
  var body = document.getElementById('mb-sec-' + id);
  var chevron = document.getElementById('mb-chevron-' + id);
  if (!body) return;
  var expanded = body.dataset.expanded === '1';
  body.dataset.expanded = expanded ? '0' : '1';
  body.style.maxHeight = expanded ? '280px' : '';
  body.style.overflowY = expanded ? 'auto' : '';
  if (chevron) chevron.style.transform = expanded ? '' : 'rotate(180deg)';
  try { localStorage.setItem('dwo_mb_sec_' + id, expanded ? '0' : '1'); } catch(e) {}
}

// ── Morning Brief — Desktop ───────────────────────────────────
function initMorningBriefDesktop() {
  var body = document.getElementById('desktop-morning-brief-body');
  if (!body) return;
  var today = tzTodayStr();
  body.innerHTML = '<div style="padding:8px;text-align:center;color:var(--text-muted)">Loading...</div>';
  var techId = AppState.userTechId || null; // v5.26.2
  var isAdminUser = AppState.userRole === 'admin';
  Promise.all([
    sb.get('dispatch_assignments', '?scheduled_date=eq.' + today + '&order=sort_order.asc&select=*,work_orders(wo_number,title,status,form_mode,customer_id,customers(name,display_name)),technicians(name)'),
    sb.get('tasks', '?task_type=eq.date&scheduled_date=eq.' + today + '&status=neq.completed&select=*,task_assignments(tech_id)'),
    sb.get('tasks', '?task_type=eq.location&status=neq.completed&select=*,task_assignments(tech_id),locations(name)'),
    (isAdminUser || techId) ? sb.get('day_review', '?clock_in=not.is.null&clock_out=is.null&review_date=lt.' + today + (isAdminUser ? '' : '&tech_id=eq.' + techId) + '&select=id,tech_id,review_date,clock_in&order=review_date.desc&limit=20') : Promise.resolve({ ok: false, data: [] }),
    techId ? sb.get('day_review', '?tech_id=eq.' + techId + '&review_date=eq.' + today + '&select=*&limit=1') : Promise.resolve({ ok: false, data: [] })
  ]).then(function(results) {
    var dispatches      = (results[0].ok ? results[0].data : []) || [];
    var dateTasks       = (results[1].ok ? results[1].data : []) || [];
    var locTasks        = (results[2].ok ? results[2].data : []) || [];
    var missingClockOut = (results[3].ok ? results[3].data : []) || [];
    var todayReview     = (results[4].ok && results[4].data && results[4].data.length) ? results[4].data[0] : null;
    renderMorningBriefDesktop(body, dispatches, dateTasks, locTasks, today, missingClockOut, todayReview);
  }).catch(function() {
    body.innerHTML = '<div style="color:var(--text-muted)">Could not load morning brief</div>';
  });
}

function renderMorningBriefDesktop(body, dispatches, dateTasks, locTasks, today, missingClockOut, todayReview) {
  missingClockOut = missingClockOut || [];
  dispatches = (dispatches || []).filter(function(d){
    return !(d.work_orders && isProcessedStatus(d.work_orders.status));
  });
  var dateStr = new Date().toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric'});
  var html = '<div style="max-width:1100px">';
  html += '<div style="font-size:22px;font-weight:700;margin-bottom:4px">Daily Dashboard</div>';
  html += '<div style="font-size:14px;color:var(--text-secondary);margin-bottom:16px">' + dateStr + '</div>';

  if (AppState.userTechId) { // v5.26.2: no technician record, no punch card
  // Punch In / Punch Out / Add Break section
  html += '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:12px 14px;margin-bottom:20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">';
  if (!todayReview || !todayReview.clock_in) {
    html += '<span style="font-size:13px;color:var(--text-muted);flex:1">Not clocked in today</span>';
    html += '<button onclick="dbDesktopPunchIn()" style="padding:7px 18px;background:#27ae60;color:#fff;border:none;border-radius:var(--radius);font-size:13px;font-weight:600;cursor:pointer">Punch In</button>';
  } else if (!todayReview.clock_out) {
    var ciTime = new Date(todayReview.clock_in).toLocaleTimeString('en-US', {hour:'numeric',minute:'2-digit',hour12:true});
    html += '<div style="flex:1"><span style="font-size:13px;font-weight:600;color:#27ae60">&#9679; Clocked in</span> <span style="font-size:12px;color:var(--text-muted)">since ' + ciTime + '</span></div>';
    html += '<button onclick="dashAddBreak()" style="padding:7px 14px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);font-size:13px;cursor:pointer">Add Break</button>';
    html += '<button onclick="dashClockOut()" style="padding:7px 16px;background:#a32d2d;color:#fff;border:none;border-radius:var(--radius);font-size:13px;font-weight:600;cursor:pointer">Punch Out</button>';
  } else {
    var ciTime2 = new Date(todayReview.clock_in).toLocaleTimeString('en-US', {hour:'numeric',minute:'2-digit',hour12:true});
    var coTime2 = new Date(todayReview.clock_out).toLocaleTimeString('en-US', {hour:'numeric',minute:'2-digit',hour12:true});
    html += '<span style="font-size:13px;color:var(--text-muted);flex:1">&#10003; Clocked in: ' + ciTime2 + ' &mdash; Out: ' + coTime2 + '</span>';
    html += '<button onclick="dbDesktopPunchIn()" style="padding:7px 14px;background:#27ae60;color:#fff;border:none;border-radius:var(--radius);font-size:13px;cursor:pointer">Clock In Again</button>';
  }
  html += '</div>';
  }

  // Payroll alert — missing clock-outs
  if (missingClockOut.length) {
    html += '<div style="background:#fff0e6;border:1.5px solid #e67e22;border-radius:var(--radius);padding:12px 16px;margin-bottom:20px">';
    html += '<div style="font-size:13px;font-weight:700;color:#c0392b;margin-bottom:8px">&#9888; Payroll Alert — Missing Clock-out</div>';
    html += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px">'+missingClockOut.length+' day'+(missingClockOut.length===1?'':'s')+' clocked in with no clock-out recorded:</div>';
    missingClockOut.forEach(function(r) {
      var tech = (AppState.allTechnicians||AppState.technicians) && (AppState.allTechnicians||AppState.technicians).find(function(t){ return t.id === r.tech_id; });
      var techName = tech ? tech.name : 'Unknown tech';
      var ciTime = r.clock_in ? new Date(r.clock_in).toLocaleTimeString('en-US', {hour:'numeric',minute:'2-digit',hour12:true}) : '';
      html += '<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-top:0.5px solid #e67e2244">';
      html += '<span style="font-size:12px"><strong>'+escHtml(r.review_date)+'</strong> &mdash; '+escHtml(techName)+' (in: '+escHtml(ciTime)+')</span>';
      html += '<a href="#" onclick="mbGoToFTLDate(\''+r.review_date+'\');return false" style="font-size:11px;color:#c0392b;text-decoration:underline">Fix in FTL</a>';
      html += '</div>';
    });
    html += '</div>';
  }

  // Invoice run not finished reminder — admin only, filled after render (v4.98, app-invoice-gen.js)
  if (can('invoicing') && typeof invRunReminderRender === 'function') html += '<div id="mb-invrun-shell" style="display:none"></div>';

  var tech = AppState.userTechId || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  function _isMyTask(t) {
    if (t.assignee_type === 'company') return true;
    if (!Array.isArray(t.task_assignments) || !t.task_assignments.length) return true;
    return t.task_assignments.some(function(a) { return a.tech_id === tech; });
  }
  var myDateTasks = tech ? (dateTasks || []).filter(_isMyTask) : (dateTasks || []);
  var myLocTasks  = tech ? (locTasks  || []).filter(_isMyTask) : (locTasks  || []);
  var taskCount = myDateTasks.length + myLocTasks.length;
  var taskBadge = taskCount + ' task' + (taskCount !== 1 ? 's' : '');
  html += mbSectionCardStart('tasks', 'Tasks', taskBadge, '');
  html += '<div id="mb-dt-tasks-shell"></div>';
  html += mbSectionCardEnd();

  var byTech = {};
  dispatches.forEach(function(d) {
    var tName = d.technicians ? d.technicians.name : 'Unassigned';
    if (!byTech[tName]) byTech[tName] = [];
    byTech[tName].push(d);
  });

  var dispBadge = dispatches.length + ' job' + (dispatches.length !== 1 ? 's' : '');
  var dispAction = '<button onclick="mbAddDispatchDesktop();event.stopPropagation()" style="padding:5px 12px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:12px;cursor:pointer;flex-shrink:0">+ Assign job</button>';
  html += mbSectionCardStart('dispatch', 'Dispatch \u2014 ' + today, dispBadge, dispAction);

  if (!dispatches.length) {
    html += '<div style="font-size:13px;color:var(--text-muted);padding:12px;border:1px dashed var(--border);border-radius:var(--radius);text-align:center">No jobs assigned today</div>';
  } else {
    Object.keys(byTech).forEach(function(tName) {
      html += '<div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:0.05em">' + escHtml(tName) + '</div>';
      byTech[tName].forEach(function(d, i) {
        var wo = d.work_orders || {};
        var isQuoted = wo.form_mode === 'quoted';
        var custName = wo.customers ? (wo.customers.display_name || wo.customers.name || '') : '';
        if (!custName) {
          var c = AppState.customers && AppState.customers.find(function(c){ return c.id === (wo.customer_id || d.customer_id); });
          if (c) custName = c.display_name || c.name || '';
        }
        var borderColor = isQuoted ? '#b45309' : '#1a3a5c';
        var quotedBadge = isQuoted ? '<span style="font-size:10px;background:#fef3c7;color:#b45309;border:1px solid #b45309;border-radius:3px;padding:1px 5px">QUOTED</span>' : '';
        var notesHtml = d.notes ? '<div style="font-size:11px;color:var(--text-muted);font-style:italic;margin-top:2px">' + escHtml(d.notes) + '</div>' : '';
        html += '<div class="mb-dt-dispatch" data-wo-id="' + d.work_order_id + '" data-dispatch-id="' + d.id + '" style="background:var(--surface);border:1px solid var(--border);border-left:4px solid ' + borderColor + ';border-radius:0 var(--radius) var(--radius) 0;padding:10px 14px;margin-bottom:6px;display:flex;align-items:center;gap:10px">';
        html += '<div style="flex:1;cursor:pointer" class="mb-dt-wo-link">';
        html += '<div style="font-size:13px;font-weight:600">' + escHtml(wo.wo_number || '') + ' &#8212; ' + escHtml(wo.title || '') + ' ' + quotedBadge + (typeof woNteBadgeSlot === 'function' ? woNteBadgeSlot(d.work_order_id, isQuoted) : '') + '</div>'; /* v5.11: NTE badge slot (admin) */
        html += '<div style="font-size:12px;color:var(--text-secondary)">' + escHtml(custName) + '</div>';
        html += notesHtml;
        html += '</div>';
        html += '<div style="display:flex;gap:4px">';
        if (i > 0) html += '<button class="mb-dt-move" data-id="' + d.id + '" data-dir="up" style="padding:4px 8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">&#8593;</button>';
        html += '<button class="mb-dt-move" data-id="' + d.id + '" data-dir="down" style="padding:4px 8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">&#8595;</button>';
        html += '<button class="mb-dt-remove" data-id="' + d.id + '" style="padding:4px 8px;border:1px solid var(--danger);border-radius:var(--radius);color:var(--danger);background:none;cursor:pointer">&times;</button>';
        html += '</div>';
        html += '</div>';
      });
    });
  }
  html += mbSectionCardEnd();

  // POs needed reminder — admin only (v4.96, app-po-reminder.js)
  if (can('purchase_orders') && typeof poReminderRender === 'function') {
    html += mbSectionCardStart('poreminder', 'POs Needed', '<span id="mb-badge-poreminder">…</span>', '');
    html += '<div id="mb-dt-po-shell"></div>';
    html += mbSectionCardEnd();
  }

  // PO dollar/expiration threshold warnings — admin only (v4.99, app-po-tracker.js)
  if (can('purchase_orders') && typeof poWarningReminderRender === 'function') {
    html += mbSectionCardStart('powarn', 'PO Warnings', '<span id="mb-badge-powarn">…</span>', '');
    html += '<div id="mb-dt-powarn-shell"></div>';
    html += mbSectionCardEnd();
  }

  // Quoted billing card — admin only (v5.01, app-quoted-billing.js)
  if (can('quoted_billing') && typeof qbDashboardRender === 'function') {
    html += mbSectionCardStart('qbilling', 'Quoted Billing', '<span id="mb-badge-qbilling">…</span>', '');
    html += '<div id="mb-dt-qbilling-shell"></div>';
    html += mbSectionCardEnd();
  }

  // NTE warnings card — admin only (v5.10, app-wo-nte.js)
  if (can('wo_nte') && typeof woNteDashRender === 'function') {
    html += mbSectionCardStart('wonte', 'NTE Warnings', '<span id="mb-badge-wonte">…</span>', '');
    html += '<div id="mb-dt-wonte-shell"></div>';
    html += mbSectionCardEnd();
  }

  // CapEx watch card — admin only (v5.12, app-wo-capex.js)
  if (can('wo_capex') && typeof wocDashRender === 'function') {
    html += mbSectionCardStart('wocapex', 'CapEx Watch', '<span id="mb-badge-wocapex">…</span>', '');
    html += '<div id="mb-dt-wocapex-shell"></div>';
    html += mbSectionCardEnd();
  }

  // Quotes card — admin only (v5.15, app-quote-tracking.js)
  if (can('quote_tracking') && typeof qtDashRender === 'function') {
    html += mbSectionCardStart('quotes', 'Quotes', '<span id="mb-badge-quotes">…</span>', '');
    html += '<div id="mb-dt-quotes-shell"></div>';
    html += mbSectionCardEnd();
  }

  // Feature Req/Bugs section card — admin only, loaded after render
  if (can('feature_req_bugs')) {
    html += mbSectionCardStart('bugreports', 'Feature Req/Bugs', '<span id="mb-badge-bugreports">…</span>', '');
    html += '<div id="mb-dt-bug-reports-shell"></div>';
    html += mbSectionCardEnd();
  }

  html += '</div>';
  body.innerHTML = html;

  body.addEventListener('click', function(e) {
    if (e.target.closest('[onclick*="mbToggleSection"]')) return;
    var removeBtn = e.target.closest('.mb-dt-remove');
    if (removeBtn) { mbRemoveDispatch(removeBtn.dataset.id); return; }
    var moveBtn = e.target.closest('.mb-dt-move');
    if (moveBtn) { mbMoveDispatch(moveBtn.dataset.id, moveBtn.dataset.dir); return; }
    var woLink = e.target.closest('.mb-dt-wo-link');
    if (woLink) { openWODetail(woLink.closest('.mb-dt-dispatch').dataset.woId); return; }
  });

  // Populate tasks section via app-tasks.js
  var taskShell = document.getElementById('mb-dt-tasks-shell');
  if (taskShell && typeof tasksRenderSection === 'function') {
    tasksRenderSection(taskShell, dateTasks, locTasks, tech, false);
  }

  // Populate invoice run reminder (admin only)
  if (can('invoicing') && typeof invRunReminderRender === 'function') invRunReminderRender('mb-invrun-shell');

  // Populate POs-needed reminder (admin only)
  if (can('purchase_orders') && typeof poReminderRender === 'function') poReminderRender('mb-dt-po-shell');

  // Populate PO dollar/expiration warnings (admin only)
  if (can('purchase_orders') && typeof poWarningReminderRender === 'function') poWarningReminderRender('mb-dt-powarn-shell');

  // Populate Quoted billing card (admin only, v5.01)
  if (can('quoted_billing') && typeof qbDashboardRender === 'function') qbDashboardRender('mb-dt-qbilling-shell');

  // Populate NTE warnings card (admin only, v5.10)
  if (can('wo_nte') && typeof woNteDashRender === 'function') woNteDashRender('mb-dt-wonte-shell');

  // Populate CapEx watch card (admin only, v5.12)
  if (can('wo_capex') && typeof wocDashRender === 'function') wocDashRender('mb-dt-wocapex-shell');

  // Populate quotes card (admin only, v5.15)
  if (can('quote_tracking') && typeof qtDashRender === 'function') qtDashRender('mb-dt-quotes-shell');

  // NTE badges on the dispatch rows (admin only, v5.11)
  if (typeof woNteBadgesFill === 'function') woNteBadgesFill(body);

  // Populate bug reports section (admin only)
  if (can('feature_req_bugs') && typeof loadBugReports === 'function') {
    loadBugReports('mb-dt-bug-reports-shell', 'dashboard');
  }
}

// ── Dispatch helpers ──────────────────────────────────────────
function mdrClockInFromSuggested(timestamp) {
  var dt = new Date(timestamp);
  var updates = { clock_in: dt.toISOString(), clock_in_backdated: true, clock_in_source: 'gps_suggested', status: 'pending', sync_status: 'pending' };
  if (!MDRState.currentDayReview) MDRState.currentDayReview = {};
  MDRState.currentDayReview.clock_in = dt.toISOString();
  mdrUpsertDayReview(updates);
  setTimeout(function() { initMorningBrief(); }, 400);
}

function mbGetCustName(wo) {
  var custName = wo.customers ? (wo.customers.display_name || wo.customers.name || '') : '';
  if (!custName) {
    var c = AppState.customers && AppState.customers.find(function(c){ return c.id === wo.customer_id; });
    if (c) custName = c.display_name || c.name || '';
  }
  return custName;
}

function mbBuildWOOptions() {
  return (AppState.workOrders || []).filter(function(w){
    var cat = statusCat(w.status);
    return w.active !== false && (cat === 'active' || cat === 'draft');
  }).map(function(w){
    var isQuoted = w.form_mode === 'quoted';
    var custName = mbGetCustName(w);
    var label = w.wo_number + ' \u2014 ' + (w.title||'') + (custName ? ' (' + custName + ')' : '') + (isQuoted ? ' [QUOTED]' : '');
    return '<option value="' + w.id + '">' + escHtml(label) + '</option>';
  }).join('');
}

function mbAddDispatch() {
  var today = tzTodayStr();
  var tech = AppState.userTechId || AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  var woOptions = mbBuildWOOptions();
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:300;display:flex;align-items:flex-end';
  overlay.innerHTML =
    '<div style="width:100%;background:var(--surface);border-radius:16px 16px 0 0;padding:20px">' +
    '<div style="font-size:15px;font-weight:700;margin-bottom:16px">Add job to today</div>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Work order</div>' +
    '<select id="mb-add-wo" style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:10px"><option value="">-- Select WO --</option>' + woOptions + '</select>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Notes (optional)</div>' +
    '<input type="text" id="mb-add-notes" placeholder="Anything to know before arriving..." style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:16px">' +
    '<div style="display:flex;gap:8px">' +
    '<button class="mb-overlay-cancel" style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:none;font-size:14px;cursor:pointer">Cancel</button>' +
    '<button class="mb-overlay-confirm" data-tech="' + tech + '" data-date="' + today + '" style="flex:1;padding:12px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:14px;font-weight:600;cursor:pointer">Add to today</button>' +
    '</div></div>';
  overlay.addEventListener('click', function(e) {
    if (e.target.closest('.mb-overlay-cancel')) { overlay.remove(); return; }
    var confirm = e.target.closest('.mb-overlay-confirm');
    if (confirm) { mbConfirmAddDispatch(confirm.dataset.tech, confirm.dataset.date, overlay); return; }
  });
  document.body.appendChild(overlay);
}

function mbConfirmAddDispatch(techId, date, overlay) {
  var woEl = document.getElementById('mb-add-wo');
  var notesEl = document.getElementById('mb-add-notes');
  var woId = woEl ? woEl.value : '';
  if (!woId) { showToast('Select a work order'); return; }
  var notes = notesEl ? notesEl.value.trim() : '';
  if (overlay) overlay.remove();
  sb.get('dispatch_assignments', '?tech_id=eq.' + techId + '&scheduled_date=eq.' + date + '&order=sort_order.desc&limit=1&select=sort_order').then(function(r) {
    var maxSort = (r.ok && r.data && r.data.length) ? (r.data[0].sort_order || 0) : 0;
    return sb.post('dispatch_assignments', {
      tech_id: techId, work_order_id: woId, scheduled_date: date,
      sort_order: maxSort + 1, notes: notes || null, status: 'assigned',
      created_by: AppState.userEmail || 'field', modified_by: AppState.userEmail || 'field'
    });
  }).then(function(r) {
    if (r && r.ok) { showToast('Job added to today'); initMorningBrief(); }
    else showToast('Error adding job');
  });
}

function mbAddDispatchDesktop() {
  var today = tzTodayStr();
  var techOptions = (AppState.technicians || []).map(function(t){
    return '<option value="' + t.id + '"' + (t.id === AppState.userTechId ? ' selected' : '') + '>' + escHtml(t.name) + '</option>';
  }).join('');
  var woOptions = mbBuildWOOptions();
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:300;display:flex;align-items:center;justify-content:center';
  overlay.innerHTML =
    '<div style="background:var(--surface);border-radius:12px;padding:24px;width:420px;max-width:90vw">' +
    '<div style="font-size:16px;font-weight:700;margin-bottom:16px">Assign job</div>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Technician</div>' +
    '<select id="mb-add-tech" style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:10px">' + techOptions + '</select>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Date</div>' +
    '<input type="date" id="mb-add-date" value="' + today + '" style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:10px">' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Work order</div>' +
    '<select id="mb-add-wo-dt" style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:10px"><option value="">-- Select WO --</option>' + woOptions + '</select>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Notes (optional)</div>' +
    '<input type="text" id="mb-add-notes-dt" placeholder="Anything to know before arriving..." style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:16px">' +
    '<div style="display:flex;gap:8px">' +
    '<button class="mb-overlay-cancel" style="flex:1;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:none;font-size:13px;cursor:pointer">Cancel</button>' +
    '<button class="mb-overlay-confirm-dt" style="flex:1;padding:10px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:13px;font-weight:600;cursor:pointer">Assign</button>' +
    '</div></div>';
  overlay.addEventListener('click', function(e) {
    if (e.target.closest('.mb-overlay-cancel')) { overlay.remove(); return; }
    if (e.target.closest('.mb-overlay-confirm-dt')) { mbConfirmAddDispatchDesktop(overlay); return; }
  });
  document.body.appendChild(overlay);
}

function mbConfirmAddDispatchDesktop(overlay) {
  var techEl = document.getElementById('mb-add-tech');
  var dateEl = document.getElementById('mb-add-date');
  var woEl = document.getElementById('mb-add-wo-dt');
  var notesEl = document.getElementById('mb-add-notes-dt');
  var techId = techEl ? techEl.value : '';
  var date = dateEl ? dateEl.value : '';
  var woId = woEl ? woEl.value : '';
  if (!woId) { showToast('Select a work order'); return; }
  var notes = notesEl ? notesEl.value.trim() : '';
  if (overlay) overlay.remove();
  sb.get('dispatch_assignments', '?tech_id=eq.' + techId + '&scheduled_date=eq.' + date + '&order=sort_order.desc&limit=1&select=sort_order').then(function(r) {
    var maxSort = (r.ok && r.data && r.data.length) ? (r.data[0].sort_order || 0) : 0;
    return sb.post('dispatch_assignments', {
      tech_id: techId, work_order_id: woId, scheduled_date: date,
      sort_order: maxSort + 1, notes: notes || null, status: 'assigned',
      created_by: AppState.userEmail || 'field', modified_by: AppState.userEmail || 'field'
    });
  }).then(function(r) {
    if (r && r.ok) { showToast('Job assigned'); initMorningBriefDesktop(); }
    else showToast('Error assigning job');
  });
}

function mbRemoveDispatch(id) {
  if (!confirm('Remove this job from the list?')) return;
  sb.delete('dispatch_assignments', '?id=eq.' + id).then(function() {
    showToast('Removed');
    if (AppState.desktopPanel === 'morningbrief') initMorningBriefDesktop();
    else initMorningBrief();
  });
}

function mbMoveDispatch(id, dir) {
  var today = tzTodayStr();
  var tech = AppState.userTechId || AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  sb.get('dispatch_assignments', '?tech_id=eq.' + tech + '&scheduled_date=eq.' + today + '&order=sort_order.asc&select=id,sort_order').then(function(r) {
    if (!r.ok || !r.data) return;
    var items = r.data;
    var idx = items.findIndex(function(i){ return i.id === id; });
    if (idx < 0) return;
    var swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= items.length) return;
    var aSort = items[idx].sort_order;
    var bSort = items[swapIdx].sort_order;
    Promise.all([
      sb.patch('dispatch_assignments', '?id=eq.' + items[idx].id, {sort_order: bSort}),
      sb.patch('dispatch_assignments', '?id=eq.' + items[swapIdx].id, {sort_order: aSort})
    ]).then(function() {
      if (AppState.desktopPanel === 'morningbrief') initMorningBriefDesktop();
      else initMorningBrief();
    });
  });
}

function mbAddTask() {
  var today = tzTodayStr();
  var tech = AppState.userTechId || AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:300;display:flex;align-items:flex-end';
  overlay.innerHTML =
    '<div style="width:100%;background:var(--surface);border-radius:16px 16px 0 0;padding:20px">' +
    '<div style="font-size:15px;font-weight:700;margin-bottom:16px">Add task</div>' +
    '<input type="text" id="mb-task-title" placeholder="What needs to be done?" style="width:100%;font-size:14px;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:10px">' +
    '<input type="text" id="mb-task-notes" placeholder="Notes (optional)" style="width:100%;font-size:13px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:16px">' +
    '<div style="display:flex;gap:8px">' +
    '<button class="mb-overlay-cancel" style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:none;font-size:14px;cursor:pointer">Cancel</button>' +
    '<button class="mb-overlay-confirm-task" data-tech="' + tech + '" data-date="' + today + '" style="flex:1;padding:12px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:14px;font-weight:600;cursor:pointer">Add task</button>' +
    '</div></div>';
  overlay.addEventListener('click', function(e) {
    if (e.target.closest('.mb-overlay-cancel')) { overlay.remove(); return; }
    var confirm = e.target.closest('.mb-overlay-confirm-task');
    if (confirm) { mbConfirmAddTask(confirm.dataset.tech, confirm.dataset.date, overlay); return; }
  });
  document.body.appendChild(overlay);
  setTimeout(function(){ var el = document.getElementById('mb-task-title'); if(el) el.focus(); }, 100);
}

function mbConfirmAddTask(techId, date, overlay) {
  var titleEl = document.getElementById('mb-task-title');
  var notesEl = document.getElementById('mb-task-notes');
  var title = titleEl ? titleEl.value.trim() : '';
  if (!title) { showToast('Enter a task description'); return; }
  var notes = notesEl ? notesEl.value.trim() : '';
  if (overlay) overlay.remove();
  sb.post('tasks', {
    scheduled_date: date, title: title, notes: notes || null,
    status: 'open', priority: 'normal',
    created_by: AppState.userEmail || 'field', modified_by: AppState.userEmail || 'field'
  }).then(function(r) {
    if (!r.ok) { showToast('Error saving task'); return; }
    sb.post('task_assignments', { task_id: r.data[0].id, tech_id: techId, role: 'primary' }).then(function() {
      showToast('Task added');
      if (AppState.desktopPanel === 'morningbrief') initMorningBriefDesktop();
      else initMorningBrief();
    });
  });
}

function mbToggleTask(id, done) {
  sb.patch('tasks', '?id=eq.' + id, { status: done ? 'done' : 'open', modified_at: new Date().toISOString() }).then(function() {
    if (AppState.desktopPanel === 'morningbrief') initMorningBriefDesktop();
    else initMorningBrief();
  });
}

// ── End of Day / Exception Queue ─────────────────────────────
function mdrGoToEndOfDay() {
  initEndOfDay();
  pushScreen('screen-end-of-day', 'End of Day');
}

function initEndOfDay() {
  var shell = document.getElementById('end-of-day-shell');
  if (!shell) return;
  shell.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted)">Loading...</div>';
  var tech = AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  _eodLoadQueue(shell, tech, false);
}

function initEndOfDayDesktop() {
  var body = document.getElementById('desktop-end-of-day-body');
  if (!body) return;
  body.innerHTML = '<div style="padding:8px;text-align:center;color:var(--text-muted)">Loading...</div>';
  var tech = AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  _eodLoadQueue(body, tech, true);
}

function _eodLoadQueue(container, tech, isDesktop) {
  var today = tzTodayStr();
  var systemStart = AppState.settings.system_start_date || '2026-07-15';
  Promise.all([
    sb.get('day_review', '?tech_id=eq.' + tech + '&review_date=lte.' + today + '&review_date=gte.' + systemStart + '&order=review_date.desc&select=*'),
    sb.get('hours_entries', '?tech_id=eq.' + tech + '&entry_date=gte.' + systemStart + '&entry_date=lte.' + today + '&active=eq.true&select=hours,entry_date'),
    sb.get('day_breaks', '?tech_id=eq.' + tech + '&review_date=gte.' + systemStart + '&review_date=lte.' + today + '&select=review_date,break_start,break_end')
  ]).then(function(res) {
    var reviews = res[0].ok ? (res[0].data || []) : [];
    var entries = res[1].ok ? (res[1].data || []) : [];
    var breaks  = res[2].ok ? (res[2].data || []) : [];
    var billedByDate = {};
    entries.forEach(function(e) {
      billedByDate[e.entry_date] = (billedByDate[e.entry_date] || 0) + parseFloat(e.hours || 0);
    });
    var breakMinByDate = {};
    breaks.forEach(function(b) {
      if (!b.break_start || !b.break_end) return;
      var dur = Math.max(0, (new Date(b.break_end) - new Date(b.break_start)) / 60000);
      breakMinByDate[b.review_date] = (breakMinByDate[b.review_date] || 0) + dur;
    });
    var exceptions = [];
    var weekStart = _eodWeekStart(today);
    var weekOnClockMin = 0, weekBilledH = 0;

    reviews.forEach(function(r) {
      var date = r.review_date;
      var status = r.status || 'none';
      var billedH = billedByDate[date] || 0;
      var onClockMin = 0;
      if (r.clock_in) {
        var ci = new Date(r.clock_in);
        var co = r.clock_out ? new Date(r.clock_out) : (date === today ? new Date() : null);
        if (co) onClockMin = Math.max(0, Math.round((co - ci) / 60000));
      }
      var breakMin = breakMinByDate[date] || 0;
      var onClockH = Math.max(0, (onClockMin - breakMin)) / 60;
      var pct = onClockH > 0 ? Math.round((billedH / onClockH) * 100) : null;
      var gapH = Math.max(0, onClockH - billedH);
      if (date >= weekStart && date <= today) { weekOnClockMin += (onClockMin - breakMin); weekBilledH += billedH; }
      if (date === today) {
        exceptions.push({ date: date, status: status, billedH: billedH, onClockH: onClockH, gapH: gapH, pct: pct, clockOut: r.clock_out, clockIn: r.clock_in, isToday: true });
        return;
      }
      var flags = [];
      if (!r.clock_out) flags.push('unclosed');
      if (status === 'kicked_back') flags.push('kicked_back');
      if (status !== 'accepted') flags.push('unreviewed');
      if (gapH > 0.5) flags.push('gap');
      if (flags.length) exceptions.push({ date: date, status: status, billedH: billedH, onClockH: onClockH, gapH: gapH, pct: pct, clockOut: r.clock_out, clockIn: r.clock_in, flags: flags });
    });

    Object.keys(billedByDate).forEach(function(date) {
      if (date === today) return;
      var hasReview = reviews.some(function(r){ return r.review_date === date; });
      if (!hasReview && billedByDate[date] > 0) {
        exceptions.push({ date: date, status: 'no_record', billedH: billedByDate[date], onClockH: 0, gapH: 0, pct: null, flags: ['no_record'] });
      }
    });

    exceptions.sort(function(a, b) {
      if (a.isToday) return -1; if (b.isToday) return 1;
      return b.date < a.date ? -1 : b.date > a.date ? 1 : 0;
    });

    _eodRenderQueue(container, exceptions, weekOnClockMin, weekBilledH, isDesktop);
  });
}

function _eodWeekStart(today) {
  var d = new Date(today + 'T12:00:00');
  var day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return d.toISOString().slice(0, 10);
}

function _eodToggleShowAll() {
  _eodShowAll = !_eodShowAll;
  if (_eodLastRenderData) {
    _eodRenderQueue(
      _eodLastRenderData.container,
      _eodLastRenderData.exceptions,
      _eodLastRenderData.weekOnClockMin,
      _eodLastRenderData.weekBilledH,
      _eodLastRenderData.isDesktop
    );
  }
}

function _eodRenderQueue(container, exceptions, weekOnClockMin, weekBilledH, isDesktop) {
  _eodLastRenderData = { container: container, exceptions: exceptions, weekOnClockMin: weekOnClockMin, weekBilledH: weekBilledH, isDesktop: isDesktop };

  // Filter accepted entries unless show-all is on
  var visibleExceptions = _eodShowAll ? exceptions : exceptions.filter(function(ex) {
    return ex.isToday || ex.status !== 'accepted';
  });

  var weekOnClockH = weekOnClockMin / 60;
  var weekPct = weekOnClockH > 0 ? Math.round((weekBilledH / weekOnClockH) * 100) : null;
  var pctColor = function(p) { return p >= 80 ? '#27ae60' : p >= 60 ? '#854f0b' : '#a32d2d'; };
  var fmtDate = function(d) {
    var p = d.split('-');
    var dt = new Date(parseInt(p[0]), parseInt(p[1])-1, parseInt(p[2]));
    return dt.toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
  };

  var hiddenCount = exceptions.length - visibleExceptions.length;

  var html = '<div style="padding:16px' + (isDesktop ? ';max-width:1100px' : '') + '">';
  html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">';
  html += '<div style="font-size:20px;font-weight:700">Exceptions Queue</div>';
  html += '<button onclick="_eodToggleShowAll()" style="font-size:12px;padding:4px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);cursor:pointer">' + (_eodShowAll ? 'Active Only' : 'Show All' + (hiddenCount > 0 ? ' (' + hiddenCount + ' hidden)' : '')) + '</button>';
  html += '</div>';

  // Weekly summary bar
  html += '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:12px 14px;margin-bottom:16px;display:flex;align-items:center;gap:16px">';
  html += '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);letter-spacing:.05em;white-space:nowrap">This Week</div>';
  html += '<div style="display:flex;gap:16px;flex:1">';
  html += '<div style="text-align:center"><div style="font-size:15px;font-weight:700">' + weekOnClockH.toFixed(1) + 'h</div><div style="font-size:10px;color:var(--text-muted)">On Clock</div></div>';
  html += '<div style="text-align:center"><div style="font-size:15px;font-weight:700;color:#27ae60">' + weekBilledH.toFixed(1) + 'h</div><div style="font-size:10px;color:var(--text-muted)">Billed</div></div>';
  if (weekPct !== null) html += '<div style="text-align:center"><div style="font-size:15px;font-weight:700;color:' + pctColor(weekPct) + '">' + weekPct + '%</div><div style="font-size:10px;color:var(--text-muted)">Efficiency</div></div>';
  html += '</div></div>';

  if (!visibleExceptions.length) {
    html += '<div style="text-align:center;padding:32px 16px;color:var(--text-muted);font-size:14px">&#10003; All caught up</div>';
    html += '</div>';
    container.innerHTML = html;
    return;
  }

  visibleExceptions.forEach(function(ex) {
    var flags = ex.flags || [];
    var isRed = flags.indexOf('kicked_back') >= 0 || flags.indexOf('unclosed') >= 0;
    var isAmber = !isRed && flags.length > 0;
    var borderColor = isRed ? '#e24b4a' : isAmber ? '#ef9f27' : 'var(--border)';
    var headBg = isRed ? '#fcebeb' : isAmber ? '#faeeda' : 'var(--surface)';

    html += '<div style="border:1px solid ' + borderColor + ';border-radius:var(--radius);margin-bottom:10px;overflow:hidden">';
    html += '<div style="padding:10px 12px;background:' + headBg + ';display:flex;align-items:center;gap:6px;flex-wrap:wrap">';
    html += '<div style="font-size:13px;font-weight:700;flex-shrink:0;margin-right:4px">' + (ex.isToday ? 'Today' : fmtDate(ex.date)) + '</div>';
    if (flags.indexOf('kicked_back') >= 0)  html += '<span style="font-size:10px;padding:2px 7px;background:#fcebeb;color:#a32d2d;border-radius:99px;font-weight:700">Kicked Back</span>';
    if (flags.indexOf('unclosed') >= 0)     html += '<span style="font-size:10px;padding:2px 7px;background:#fcebeb;color:#a32d2d;border-radius:99px;font-weight:700">Unclosed</span>';
    if (flags.indexOf('unreviewed') >= 0 && flags.indexOf('kicked_back') < 0) html += '<span style="font-size:10px;padding:2px 7px;background:#faeeda;color:#854f0b;border-radius:99px;font-weight:700">Unreviewed</span>';
    if (flags.indexOf('gap') >= 0)          html += '<span style="font-size:10px;padding:2px 7px;background:#faeeda;color:#854f0b;border-radius:99px;font-weight:700">Gap</span>';
    if (flags.indexOf('no_record') >= 0)    html += '<span style="font-size:10px;padding:2px 7px;background:#faeeda;color:#854f0b;border-radius:99px;font-weight:700">No Record</span>';
    if (ex.status === 'accepted')           html += '<span style="font-size:10px;padding:2px 7px;background:#eaf3de;color:#3b6d11;border-radius:99px;font-weight:700">&#10003; Accepted</span>';
    html += '</div>';

    html += '<div style="padding:8px 12px;display:flex;gap:12px;align-items:center;border-top:1px solid ' + borderColor + '">';
    html += '<div style="text-align:center"><div style="font-size:14px;font-weight:700">' + ex.onClockH.toFixed(1) + 'h</div><div style="font-size:10px;color:var(--text-muted)">On Clock</div></div>';
    html += '<div style="text-align:center"><div style="font-size:14px;font-weight:700;color:#27ae60">' + ex.billedH.toFixed(1) + 'h</div><div style="font-size:10px;color:var(--text-muted)">Billed</div></div>';
    if (ex.pct !== null) html += '<div style="text-align:center"><div style="font-size:14px;font-weight:700;color:' + pctColor(ex.pct) + '">' + ex.pct + '%</div><div style="font-size:10px;color:var(--text-muted)">Billed %</div></div>';
    if (ex.gapH > 0.5)  html += '<div style="text-align:center"><div style="font-size:14px;font-weight:700;color:#854f0b">' + ex.gapH.toFixed(1) + 'h</div><div style="font-size:10px;color:var(--text-muted)">Gap</div></div>';
    html += '<div style="flex:1"></div>';
    if (ex.isToday && !ex.clockOut) html += '<button onclick="eodClockOut()" style="font-size:12px;padding:5px 12px;background:#a32d2d;color:#fff;border:none;border-radius:var(--radius);cursor:pointer;font-weight:600">Clock Out</button>';
    html += '<button data-eod-date="' + ex.date + '" onclick="eodGoToFTL(this.getAttribute(\'data-eod-date\'))" style="font-size:12px;padding:5px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);cursor:pointer">&#8594; FTL</button>';
    html += '</div></div>';
  });

  html += '</div>';
  container.innerHTML = html;
}

function eodClockOut() {
  // v5.21 (change 2b) — today's Clock Out always writes to TODAY, for the technician the queue loaded for.
  // MDRState.selectedDate and .tech can be left on a past day or another technician by the FTL, so both are
  // set here, and the window's date and name come from the same values that are written.
  var eodToday = tzTodayStr();
  var eodTech = AppState.userTechId || MDRState.tech || (AppState.technicians && AppState.technicians[0] && AppState.technicians[0].id);
  MDRState.selectedDate = eodToday;
  MDRState.tech = eodTech;
  var now = new Date();
  var nowStr = now.getHours().toString().padStart(2,'0') + ':' + now.getMinutes().toString().padStart(2,'0');
  var overlay = document.createElement('div');
  overlay._eodDate = eodToday;
  overlay._eodTech = eodTech;
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:300;display:flex;align-items:flex-end';
  overlay.innerHTML =
    '<div style="width:100%;background:var(--surface);border-radius:16px 16px 0 0;padding:20px">' +
    '<div style="font-size:15px;font-weight:700;margin-bottom:4px">Punch out today&#39;s shift</div>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">' + escHtml(drPunchSubtitle(eodToday, eodTech, false)) + '</div>' +
    '<div style="font-size:13px;color:var(--text-muted);margin-bottom:4px">Clock-out time:</div>' +
    '<input type="time" id="eod-clockout-time" value="' + nowStr + '" style="width:100%;font-size:18px;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);margin-bottom:16px">' +
    '<div style="display:flex;gap:8px">' +
    '<button class="eod-cancel" style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:none;font-size:14px;cursor:pointer">Cancel</button>' +
    '<button class="eod-confirm" style="flex:1;padding:12px;background:#a32d2d;color:#fff;border:none;border-radius:var(--radius);font-size:14px;font-weight:600;cursor:pointer">Clock Out</button>' +
    '</div></div>';
  overlay.addEventListener('click', function(e) {
    if (e.target.closest('.eod-cancel')) { overlay.remove(); return; }
    if (e.target.closest('.eod-confirm')) { eodConfirmClockOut(overlay); return; }
  });
  document.body.appendChild(overlay);
}

function eodConfirmClockOut(overlay) {
  var timeEl = document.getElementById('eod-clockout-time');
  if (!timeEl) return;
  var timeVal = timeEl.value;
  if (overlay) overlay.remove();
  // v5.21 (change 2b) — write to the date and technician the window was opened for, not whatever the FTL last showed
  var today = (overlay && overlay._eodDate) || tzTodayStr();
  MDRState.selectedDate = today;
  if (overlay && overlay._eodTech) MDRState.tech = overlay._eodTech;
  var dt = new Date(today + 'T' + timeVal + ':00');
  var isBackdated = dt < new Date(new Date() - 60000);
  mdrUpsertDayReview({clock_out: dt.toISOString(), clock_out_backdated: isBackdated, clock_out_source: 'manual'});
  showToast('Day closed out');
  setTimeout(function() { initEndOfDay(); }, 400);
}

function dbDesktopPunchIn() {
  var today = tzTodayStr();
  var techId = AppState.userTechId || MDRState.tech;
  if (!techId) { showToast('Cannot identify your technician account. Please reload.'); return; }
  var now = new Date();
  var nowStr = now.getHours().toString().padStart(2,'0') + ':' + now.getMinutes().toString().padStart(2,'0');
  var techSchedule = AppState._techSchedules ? (AppState._techSchedules[techId] || []) : [];
  var dow = now.getDay();
  var sched = techSchedule.find(function(s){ return s.day_of_week === dow; });
  var rawStart = sched ? (sched.expected_start || '').substring(0,5) : '';
  var defaultVal = (rawStart && rawStart !== '00:00') ? rawStart : nowStr;
  drShowTimePicker('Clock In', defaultVal, function(time) {
    if (!time) return;
    var dt = new Date(today + 'T' + time + ':00');
    if (isNaN(dt.getTime())) { showToast('Invalid time selected'); return; }
    var clockInIso = dt.toISOString();
    var isBackdated = dt < new Date(Date.now() - 60000);
    // Keep MDRState in sync
    MDRState.selectedDate = today;
    MDRState.tech = techId;
    if (!MDRState.currentDayReview) MDRState.currentDayReview = {};
    MDRState.currentDayReview.clock_in = clockInIso;
    var updates = { clock_in: clockInIso, clock_in_backdated: isBackdated, clock_in_source: 'manual', status: 'pending', sync_status: 'pending', modified_by: AppState.userEmail, modified_at: new Date().toISOString() };
    // Write directly with callback so desktop refreshes only after Supabase confirms
    sb.get('day_review', '?tech_id=eq.' + techId + '&review_date=eq.' + today + '&select=id&limit=1').then(function(r) {
      var existing = r.ok && r.data && r.data.length ? r.data[0] : null;
      var op = existing
        ? sb.patch('day_review', existing.id, updates)
        : sb.post('day_review', Object.assign({ tech_id: techId, review_date: today, created_by: AppState.userEmail }, updates));
      op.then(function(r2) {
        if (r2.ok) { initMorningBriefDesktop(); }
        else { showToast('Error saving punch record'); console.error('Punch-in save failed', r2); }
      });
    }).catch(function(e) {
      showToast('Network error saving punch');
      console.error('Punch-in error', e);
    });
  });
}

function dashClockOut() {
  var today = tzTodayStr();
  MDRState.selectedDate = today;
  eodClockOut();
}

function dashAddBreak() {
  var now = new Date();
  var nowStr = now.getHours().toString().padStart(2,'0') + ':' + now.getMinutes().toString().padStart(2,'0');
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:300;display:flex;align-items:center;justify-content:center;padding:16px';
  overlay.innerHTML =
    '<div style="background:var(--surface);border-radius:12px;padding:20px;width:min(400px,100%)">' +
    '<div style="font-size:15px;font-weight:700;margin-bottom:4px">Add Break</div>' +
    '<div style="font-size:12px;color:var(--text-muted);margin-bottom:16px">Record a break to exclude from time calculations.</div>' +
    '<div style="display:flex;gap:12px;margin-bottom:16px">' +
    '<div style="flex:1"><div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Break Start</div>' +
    '<input type="time" id="dash-break-start" value="' + nowStr + '" style="width:100%;font-size:16px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);box-sizing:border-box"></div>' +
    '<div style="flex:1"><div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Break End</div>' +
    '<input type="time" id="dash-break-end" value="' + nowStr + '" style="width:100%;font-size:16px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);box-sizing:border-box"></div>' +
    '</div>' +
    '<div style="display:flex;gap:8px">' +
    '<button class="dash-break-cancel" style="flex:1;padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:none;font-size:14px;cursor:pointer">Cancel</button>' +
    '<button class="dash-break-save" style="flex:1;padding:10px;background:#1a3a5c;color:#fff;border:none;border-radius:var(--radius);font-size:14px;font-weight:600;cursor:pointer">Save Break</button>' +
    '</div></div>';
  overlay.addEventListener('click', function(e) {
    if (e.target.closest('.dash-break-cancel')) { overlay.remove(); return; }
    if (e.target.closest('.dash-break-save')) {
      var startEl = document.getElementById('dash-break-start');
      var endEl = document.getElementById('dash-break-end');
      if (!startEl || !endEl) return;
      var today = tzTodayStr();
      var breakStart = new Date(today + 'T' + startEl.value + ':00').toISOString();
      var breakEnd = new Date(today + 'T' + endEl.value + ':00').toISOString();
      if (breakEnd <= breakStart) { showToast('End time must be after start time'); return; }
      var techId = AppState.userTechId || MDRState.tech;
      sb.post('day_breaks', { tech_id: techId, review_date: today, break_start: breakStart, break_end: breakEnd, created_by: AppState.userEmail || null }).then(function(r) {
        if (r.ok) { showToast('Break saved'); overlay.remove(); }
        else showToast('Error saving break');
      });
    }
  });
  document.body.appendChild(overlay);
}

function mdrGoToFieldLog() {
  initMobileDailyReview();
  pushScreen('screen-mobile-dailyreview', 'Field Travel Log');
}

function eodGoToFTL(dateStr) {
  var isMobile = window.innerWidth < 768;
  if (isMobile) {
    MDRState.selectedDate = dateStr;
    MDRState.weekStart = drGetMonday(new Date(dateStr + 'T12:00:00'));
    initMobileDailyReview();
    pushScreen('screen-mobile-dailyreview', 'Field Travel Log');
  } else {
    mbGoToFTLDate(dateStr);
  }
}
