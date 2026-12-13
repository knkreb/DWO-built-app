// app-access.js — v5.26.2 cleanup build (spec: docs/specs/v5.26.2-cleanup.md)
// Screen-level rules: who sees quote dollars, admin-only buttons, and a clean sign-out.
// This hides things in the app only; database policies are unchanged.

function canSeeQuoteDollars() { return can('quoted_billing'); }
function quoteHidden(wo) { return !!wo && wo.form_mode === 'quoted' && !canSeeQuoteDollars(); }

// Cached pipeline amount as this user may see it: null for a hidden quoted work order.
function woShownAmount(wo) { return quoteHidden(wo) ? null : AppState.projectedCache[wo.id]; }

// Money on the work order screens is wrapped in .q-money; the class below hides it for the open work order.
// Values stay in the page so a hidden Sell or Margin box still saves what it did before.
function quoteMoneyApply() { document.body.classList.toggle('hide-quote-money', quoteHidden(AppState.currentWO)); }

// Export buttons need Exports access.
function accessApplyButtons() {
  var ok = can('exports');
  ['btn-export-filtered', 'btn-export-selected'].forEach(function(id) {
    var el = document.getElementById(id); if (el) el.style.display = ok ? '' : 'none';
  });
}
function exportDenied() {
  if (can('exports')) return false;
  showToast("You don't have permission to export");
  return true;
}

// Sign out and drop everything loaded for the last user. Works even if the server call fails.
// Offline, a reload would show the browser's error page, so only the login is cleared.
function signOutAndReset() {
  var done = function() {
    AppState.session = null; AppState.userRole = null; AppState.profile = null; AppState.userTechId = null;
    AppState.screenStack = [];
    localStorage.removeItem('dwo_session');
    if (navigator.onLine) { location.reload(); return; }
    showScreen('screen-login'); showHeader(false);
  };
  var call;
  try { call = sb.signOut(); } catch (e) { call = Promise.reject(e); }
  return call.then(done, done);
}
