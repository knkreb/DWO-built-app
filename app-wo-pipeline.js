// app-wo-pipeline.js — v5.25.2
// One shared rule for the forward-looking "pipeline" dollars of a work order (what is still to be billed).
// Used by the work order screen totals, the desktop totals bar refresh, and the list cache that feeds the
// aging ribbon, the Projected column and invProj. Spec: docs/specs/v5.25.2-small-fixes.md, sections D and E.
//
//   T&M:    billable hours x rate + parts sell - credits   (non-billable hours never count)
//   Quoted: quoted_amount - amounts of active milestones that have left DWO, floored at 0
//
// A milestone has "left DWO" once it is handed off to accounting: exported (Zed Axis today), billed or paid.
// The coming direct-to-QuickBooks export only has to set the same exported marker (exported_at) for this to keep working.

function woMilestoneLeftDWO(m) {
  if (!m || m.active === false) return false;
  if (typeof qbIsLocked === 'function') return qbIsLocked(m);
  return !!m.exported_at || m.status === 'billed' || m.status === 'paid';
}

function woHoursValue(hours) {
  return (hours || []).reduce(function(s, e) {
    if (e.active === false || !e.billable) return s; // same rule as the work order screen (v4.60)
    var ht = e.hours_types;
    var rate = parseFloat(AppState.settings[ht && ht.internal_rate_key] || 0);
    return s + parseFloat(e.hours || 0) * rate;
  }, 0);
}

function woPipelineAmount(wo, hours, lines, milestones) {
  if (!wo) return 0;
  if (wo.form_mode === 'quoted') {
    var q = parseFloat(wo.quoted_amount);
    if (!(q > 0)) return 0;
    var gone = (milestones || []).reduce(function(s, m) {
      return woMilestoneLeftDWO(m) ? s + (parseFloat(m.amount) || 0) : s;
    }, 0);
    return Math.max(0, Math.round((q - gone) * 100) / 100);
  }
  var act = (lines || []).filter(function(e){ return e.active !== false; });
  var parts = act.filter(function(e){ return e.transaction_type !== 'vendor_credit'; })
                 .reduce(function(s, e){ return s + parseFloat(e.sell_total || 0); }, 0);
  var credits = act.filter(function(e){ return e.transaction_type === 'vendor_credit'; })
                   .reduce(function(s, e){ return s + parseFloat(e.sell_total || 0); }, 0);
  return woHoursValue(hours) + parts - credits;
}

// Label for the Total line: quoted jobs show what is left to bill.
function woPipelineLabel(wo) {
  return (wo && wo.form_mode === 'quoted') ? 'Remaining to bill' : 'Total';
}
