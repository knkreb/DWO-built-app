/* app-wo-numbering.js — v5.25.4 Work order numbering in the database.
   Spec: docs/specs/v5.25.4-wo-numbering.md
   The database hands out the work order number when the row is inserted (trigger trg_wo_number_assign).
   The app sends no number, sends its own uuid id, and reads the assigned number from the saved row.
   Offline rules this file keeps open for the later offline draft build:
   1. The id (uuid), not the number, is the identity.
   2. Inserts are safe to repeat (same id twice leaves one work order).
   3. The number is assigned only by the database, only at insert.
   4. The app treats the number as possibly missing (WO_NUMBER_PENDING_LABEL).
   5. Replay order: a queued new work order must replay before the entries that belong to it (later build). */

var WO_NUMBER_PENDING_LABEL = 'Draft (number pending)';

/* Label for a work order's number; shows the pending label when the number is empty. */
function woNumLabel(wo) {
  return (wo && wo.wo_number) ? wo.wo_number : WO_NUMBER_PENDING_LABEL;
}

/* New uuid for a work order id, made in the app so a retry can never create a second work order. */
function woNewId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* Readable failure text for a work order save: the database's message plus the work order's id. */
function woCreateFailText(r) {
  var msg = (r && r.errorText) ? r.errorText : 'save failed';
  var id = (r && r.woId) ? String(r.woId).substring(0, 8) : '';
  return msg + (id ? ' (id ' + id + ')' : '');
}

/* Create a work order. The body must not carry wo_number: the database assigns it (an import may supply one,
   which the database vets). Resolves like sb.post: {ok, status, data:[row]}; on failure also errorText and woId.
   Safe to repeat: if the same id was already saved (dropped connection, retry), the saved row is returned. */
function woCreate(body) {
  var payload = Object.assign({}, body);
  if (!payload.id) payload.id = woNewId();
  var woId = payload.id;
  return sb.post('work_orders', payload).then(function(r) {
    if (r.ok && r.data && r.data.length) return r;
    var d = (r && r.data && typeof r.data === 'object') ? r.data : {};
    var text = d.message || (typeof r.data === 'string' ? r.data : '') || ('HTTP ' + (r.status || 0));
    // Same id already saved: the earlier try went through, so return that row instead of failing.
    if (r.status === 409 && /work_orders_pkey|\(id\)/.test((d.message || '') + ' ' + (d.details || ''))) {
      return sb.get('work_orders', '?id=eq.' + woId).then(function(g) {
        if (g.ok && g.data && g.data.length) return { ok: true, status: 200, data: g.data };
        return { ok: false, status: r.status, data: r.data, errorText: text, woId: woId };
      });
    }
    try { console.error('[DWO] Work order save failed:', text, 'id', woId, 'status', r.status); } catch (e) {}
    return { ok: false, status: r.status, data: r.data, errorText: text, woId: woId };
  }).catch(function(err) {
    var text = (err && err.message) || 'network error';
    try { console.error('[DWO] Work order save failed:', text, 'id', woId); } catch (e) {}
    return { ok: false, status: 0, data: null, errorText: text, woId: woId };
  });
}

/* Settings screen: the counter is no longer kept in the app, so show the live value, not the startup copy. */
function woRefreshNextNumberBox() {
  sb.get('settings', '?key=eq.wo_number_next&select=value').then(function(r) {
    if (!r.ok || !r.data || !r.data.length) return;
    var v = String(r.data[0].value);
    AppState.settings.wo_number_next = v;
    var boxes = document.querySelectorAll('.wo-next-number-input'); // both Settings copies (mobile and desktop)
    for (var i = 0; i < boxes.length; i++) boxes[i].value = v;
  });
}
