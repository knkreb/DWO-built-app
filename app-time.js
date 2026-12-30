// app-time.js — v5.26.4 Eastern time fixes (docs/specs/v5.26.4-time-fixes.md)
// Days and dates follow the Settings time zone; daylight saving comes from the zone itself.
function tzName() {
  return (typeof AppState !== 'undefined' && AppState.settings && AppState.settings.timezone) || 'America/New_York';
}

// Minutes the zone is ahead of UTC at a given instant (negative in the Americas).
function tzOffsetMinutes(ms) {
  var parts = new Intl.DateTimeFormat('en-US', { timeZone: tzName(), hourCycle: 'h23', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
  var p = {};
  parts.forEach(function(x) { p[x.type] = parseInt(x.value, 10); });
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}

// Local midnight at the start of dateStr (YYYY-MM-DD), as a UTC ISO string.
function tzDayStartUTC(dateStr) {
  var a = dateStr.split('-');
  var wall = Date.UTC(+a[0], +a[1] - 1, +a[2]);
  var guess = wall - tzOffsetMinutes(wall) * 60000;
  return new Date(wall - tzOffsetMinutes(guess) * 60000).toISOString();
}

function tzNextDayStartUTC(dateStr) {
  var a = dateStr.split('-');
  return tzDayStartUTC(new Date(Date.UTC(+a[0], +a[1] - 1, +a[2] + 1)).toISOString().slice(0, 10));
}

// Local YYYY-MM-DD for a saved value. Date-only values, and timestamps at exactly
// midnight UTC (imported dates), are returned as written.
function tzDateOf(value) {
  if (!value) return '';
  var s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var d = new Date(value);
  if (isNaN(d.getTime())) return s.split('T')[0];
  if (d.getTime() % 86400000 === 0) return d.toISOString().slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tzName(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
