/* app-desktop-parts.js — v5.25.1 (2026-11-28)
   Desktop work order "Parts & services" row: Type, Vendor, Invoice # and Billable, matching mobile.
   Spec: docs/specs/v5.25.1-small-fixes.md section B.

   ORIGIN NOTES (v5.25.1, 2026-11-28): the following functions were MOVED FROM app-core.js, where the
   originals are commented out with a matching note: dtPartsReadRow, dtPartsEditRow, dtPartsDeletedRow,
   dtSavePartsRow. The column header string in renderWODetailSpreadsheet-style desktop view now comes from
   dtPartsHeaderHtml() below.

   Rules (Kevin, 2026-11-28):
   - Type defaults to Service. Type is a <select> so typing S / V / C picks Service / Vendor Bill / Credit
     without the mouse. No other Type option may start with S, V or C. (Truck Stock is added only when the
     row being edited already is truck_stock, so an edit never changes it; it starts with T.)
   - Service hides Vendor and Invoice # (v5.25.2: Cost stays visible). Hidden fields keep their values (visibility,
     not removal), so editing a Service row never wipes stored data.
   - An edit never changes a field the row does not show: transaction_type and billable are saved from the
     row's own Type and Billable boxes, which start with the stored values. vendor_id / invoice_number are
     only written for non-Service rows.
*/

var DT_PARTS_TYPES = [
  { v: 'service',       label: 'Service' },
  { v: 'vendor_bill',   label: 'Vendor Bill' },
  { v: 'vendor_credit', label: 'Credit' }
];

function dtPartsTypeLabel(t) {
  return t === 'vendor_bill' ? 'Bill' : t === 'vendor_credit' ? 'Credit' : t === 'truck_stock' ? 'Truck' : 'Service';
}

function dtPartsHeaderHtml() {
  return '<div class="dt-col-hdr dt-parts-grid"><span>Date</span><span>Type</span><span>QBO Item</span><span>Vendor</span><span>Invoice #</span><span>Description</span><span>Qty</span>'
    + '<span style="text-align:right">Cost</span><span style="text-align:right">Margin</span><span style="text-align:right">Sell</span><span>Bill</span><span></span></div>';
}

function dtPartsVendorName(e) {
  if (!e || !e.vendor_id) return '';
  var v = (AppState.vendors || []).find(function(x){ return x.id === e.vendor_id; });
  return v ? v.name : '';
}

function dtPartsLocked() {
  return AppState.currentWO && ((typeof invWoLockedForMe==='function') ? invWoLockedForMe(AppState.currentWO) : isProcessedStatus(AppState.currentWO.status));
}

function dtPartsReadRow(e) {
  var qboName = (e.qbo_items && e.qbo_items.name) || '';
  var locked = dtPartsLocked();
  return '<div class="dt-read-row dt-parts-grid" data-eid="'+e.id+'" data-type="parts"'+(locked?'':' ondblclick="dtEditPartsRow(this)"')+'>'
    + '<span class="dt-cell">'+fmtDate(e.transaction_date)+'</span>'
    + '<span class="dt-cell dt-muted">'+dtPartsTypeLabel(e.transaction_type)+'</span>'
    + '<span class="dt-cell dt-muted">'+escHtml(qboName)+'</span>'
    + '<span class="dt-cell dt-muted dt-ellipsis">'+escHtml(dtPartsVendorName(e))+'</span>'
    + '<span class="dt-cell dt-muted dt-ellipsis">'+escHtml(e.invoice_number||'')+'</span>'
    + '<span class="dt-cell dt-ellipsis">'+escHtml(e.description||'')+'</span>'
    + '<span class="dt-cell">'+parseFloat(e.qty||1).toFixed(0)+'</span>'
    + '<span class="dt-cell dt-right q-money">$'+parseFloat(e.cost||0).toFixed(2)+'</span>'
    + '<span class="dt-cell dt-right dt-muted q-money">'+Math.round(parseFloat(e.margin||0)*100)+'%</span>'
    + '<span class="dt-cell dt-right q-money">$'+parseFloat(e.sell_total||0).toFixed(2)+'</span>'
    + '<span class="dt-cell dt-muted">'+(e.billable===false?'No':'Yes')+'</span>'
    + (locked?'<span></span>':'<button class="dt-del-btn" onclick="event.stopPropagation();dtSoftDelete(\'line_items\',\''+e.id+'\')">×</button>')
    + '</div>';
}

function dtPartsDeletedRow(e) {
  var qboName = (e.qbo_items && e.qbo_items.name) || '';
  var s = 'color:var(--text-muted);text-decoration:line-through';
  return '<div class="dt-read-row dt-parts-grid" data-eid="'+e.id+'" data-type="parts">'
    + '<span class="dt-cell" style="'+s+'">'+fmtDate(e.transaction_date)+'</span>'
    + '<span class="dt-cell dt-muted" style="'+s+'">'+dtPartsTypeLabel(e.transaction_type)+'</span>'
    + '<span class="dt-cell dt-muted" style="'+s+'">'+escHtml(qboName)+'</span>'
    + '<span class="dt-cell dt-muted dt-ellipsis" style="'+s+'">'+escHtml(dtPartsVendorName(e))+'</span>'
    + '<span class="dt-cell dt-muted dt-ellipsis" style="'+s+'">'+escHtml(e.invoice_number||'')+'</span>'
    + '<span class="dt-cell dt-ellipsis" style="'+s+'">'+escHtml(e.description||'')+'</span>'
    + '<span class="dt-cell" style="'+s+'">'+parseFloat(e.qty||1).toFixed(0)+'</span>'
    + '<span class="dt-cell dt-right q-money" style="'+s+'">$'+parseFloat(e.cost||0).toFixed(2)+'</span>'
    + '<span class="dt-cell dt-right dt-muted q-money" style="'+s+'">'+Math.round(parseFloat(e.margin||0)*100)+'%</span>'
    + '<span class="dt-cell dt-right q-money" style="'+s+'">$'+parseFloat(e.sell_total||0).toFixed(2)+'</span>'
    + '<span class="dt-cell dt-muted" style="'+s+'">'+(e.billable===false?'No':'Yes')+'</span>'
    + '<button class="dt-del-btn" style="color:var(--header-bg);font-weight:700" onclick="event.stopPropagation();dtUndoDelete(\'line_items\',\''+e.id+'\')" title="Undo delete">&#8634;</button>'
    + '</div>';
}

function dtPartsEditRow(e, isNew) {
  var id = e ? e.id : '';
  var defDate = e ? (e.transaction_date||'').split('T')[0] : todayStr();
  var defDesc = e ? (e.description||'') : '';
  var defQty = e ? parseFloat(e.qty||1) : 1;
  var defCost = e ? parseFloat(e.cost||0) : '';
  var defMargin = e ? parseFloat(e.margin||AppState.settings.default_margin||0.5) : parseFloat(AppState.settings.default_margin||0.5);
  var defSell = e ? parseFloat(e.sell_total||0) : '';
  var defQBOId = e ? (e.qbo_item_id||'') : '';
  var defType = e ? (e.transaction_type||'service') : 'service';
  var defBill = e ? (e.billable !== false) : true;
  var defVendorId = e ? (e.vendor_id||'') : '';
  var defVendorName = dtPartsVendorName(e);
  var defInvoice = e ? (e.invoice_number||'') : '';
  var hv = defType === 'service' ? 'visibility:hidden;' : '';

  var qboOptions = AppState.qboItems.map(function(q){
    return '<option value="'+q.id+'"'+(q.id===defQBOId?' selected':'')+'>'+escHtml(q.name)+'</option>';
  }).join('');
  var typeOptions = DT_PARTS_TYPES.map(function(t){
    return '<option value="'+t.v+'"'+(t.v===defType?' selected':'')+'>'+t.label+'</option>';
  }).join('');
  // An existing truck_stock row keeps its type on edit (option only exists for that row; starts with T, no clash with S/V/C).
  if (defType === 'truck_stock') typeOptions += '<option value="truck_stock" selected>Truck Stock</option>';

  return '<div class="dt-edit-row dt-parts-grid" data-eid="'+id+'" data-type="parts">'
    + '<input class="dt-input" type="date" name="transaction_date" value="'+defDate+'" tabindex="1">'
    + '<select class="dt-input" name="transaction_type" tabindex="2" onchange="dtPartsTypeChange(this)" title="Type S, V or C">'+typeOptions+'</select>'
    + '<select class="dt-input" name="qbo_item_id" tabindex="3"><option value="">— QBO Item —</option>'+qboOptions+'</select>'
    + '<div class="dt-pv-wrap" style="position:relative;'+hv+'">'
    +   '<input class="dt-input" type="text" name="vendor_name" value="'+escHtml(defVendorName)+'" placeholder="Vendor..." tabindex="4" autocomplete="off" oninput="dtVendorInput(this)" onkeydown="dtVendorKey(event,this)" onblur="setTimeout(function(){var d=document.getElementById(\'dt-vendor-global-dropdown\');if(d)d.style.display=\'none\'},200)" style="width:100%;box-sizing:border-box">'
    +   '<input type="hidden" name="vendor_id" value="'+escHtml(defVendorId)+'">'
    + '</div>'
    + '<input class="dt-input" type="text" name="invoice_number" value="'+escHtml(defInvoice)+'" placeholder="Invoice #" tabindex="5" autocomplete="off" style="'+hv+'">'
    + '<input class="dt-input" type="text" name="description" spellcheck="true" autocorrect="on" autocapitalize="sentences" value="'+escHtml(defDesc)+'" placeholder="Description" tabindex="6">'
    + '<input class="dt-input" type="number" name="qty" value="'+defQty+'" min="1" step="1" tabindex="7" style="width:50px" oninput="dtPartsRecalc(this)">'
    + '<input class="dt-input dt-right" type="number" name="cost" value="'+(defCost||'')+'" min="0" step="0.01" placeholder="0.00" tabindex="8" oninput="dtPartsRecalc(this)">'
    + '<input class="dt-input dt-right q-money" type="number" name="margin" value="'+defMargin.toFixed(2)+'" min="0" max="1" step="0.01" tabindex="9" oninput="dtPartsRecalc(this)">'
    + '<input class="dt-input dt-right q-money" type="number" name="sell_total" value="'+(defSell||'')+'" min="0" step="0.01" placeholder="0.00" tabindex="10">'
    + '<select class="dt-input" name="billable" tabindex="11"><option value="true"'+(defBill?' selected':'')+'>Yes</option><option value="false"'+(defBill?'':' selected')+'>No</option></select>'
    + '<button class="dt-del-btn" tabindex="-1" onclick="dtCancelEditRow(this)">×</button>'
    + '</div>';
}

// Apply the Service rule to a row: Vendor and Invoice # are hidden (kept in place, values kept).
// v5.25.2: Cost stays visible on Service rows (fixed-cost services such as nitrogen or coil cleaner).
function dtPartsApplyServiceRule(row) {
  var t = row.querySelector('[name="transaction_type"]');
  var isSvc = !!t && t.value === 'service';
  var vis = isSvc ? 'hidden' : '';
  var vw = row.querySelector('.dt-pv-wrap'); if (vw) vw.style.visibility = vis;
  var inv = row.querySelector('[name="invoice_number"]'); if (inv) inv.style.visibility = vis;
  var cost = row.querySelector('[name="cost"]'); if (cost) cost.style.visibility = '';
}

function dtPartsTypeChange(sel) {
  var row = sel.closest('.dt-edit-row'); if (!row) return;
  dtPartsApplyServiceRule(row);
}

// Sell follows Cost x Margin x Qty. v5.25.2: Cost is visible on Service rows, so a Service line with a cost recalculates;
// a Service row with no cost still keeps its typed Sell (editing Qty must not zero it).
function dtPartsRecalc(inp) {
  var row = inp.closest('.dt-edit-row'); if (!row) return;
  var t = row.querySelector('[name="transaction_type"]');
  var costEl = row.querySelector('[name="cost"]');
  var cost = parseFloat(costEl && costEl.value) || 0;
  if (t && t.value === 'service' && !(cost > 0)) return;
  dtRecalcSell(inp);
}

/* Vendor search (desktop): same pattern as the technician search, global dropdown so it is never clipped by the grid. */
// Typing changes the text, so the stored vendor id no longer applies until a vendor is picked again.
function dtVendorInput(inp) {
  var wrap = inp.parentElement;
  var hid = wrap ? wrap.querySelector('[name="vendor_id"]') : null;
  if (hid) hid.value = '';
  dtVendorSearch(inp);
}
function dtVendorSearch(inp) {
  var dropdown = document.getElementById('dt-vendor-global-dropdown');
  if (!dropdown) return;
  var wrap = inp.parentElement;
  var q = inp.value.toLowerCase().trim();
  if (!q) { dropdown.style.display = 'none'; return; }
  var matches = (AppState.vendors || []).filter(function(v){ return v.name.toLowerCase().indexOf(q) >= 0; }).slice(0, 10);
  if (!matches.length) { dropdown.style.display = 'none'; return; }
  dropdown.innerHTML = matches.map(function(v){
    return '<div data-vid="'+v.id+'" style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--border)" onmousedown="event.preventDefault()" onclick="dtVendorSelect(this)">'+escHtml(v.name)+'</div>';
  }).join('');
  var rect = inp.getBoundingClientRect();
  dropdown.style.top = rect.bottom + 'px';
  dropdown.style.left = rect.left + 'px';
  dropdown.style.width = Math.max(220, rect.width) + 'px';
  dropdown.style.display = 'block';
  dropdown._inp = inp;
}

function dtVendorSelect(el) {
  var dropdown = document.getElementById('dt-vendor-global-dropdown');
  var inp = dropdown && dropdown._inp; if (!inp) return;
  var wrap = inp.parentElement;
  var hid = wrap ? wrap.querySelector('[name="vendor_id"]') : null;
  inp.value = el.textContent;
  if (hid) hid.value = el.getAttribute('data-vid');
  dropdown.style.display = 'none';
  var row = inp.closest('.dt-edit-row');
  if (row) { var next = row.querySelector('[name="invoice_number"]'); if (next) next.focus(); }
}

function dtVendorKey(ev, inp) {
  var dropdown = document.getElementById('dt-vendor-global-dropdown');
  if (!dropdown || dropdown.style.display === 'none') return;
  var items = dropdown.querySelectorAll('div');
  if (ev.key === 'Escape') { dropdown.style.display = 'none'; }
  if ((ev.key === 'Enter' || ev.key === 'Tab') && items.length >= 1) { ev.preventDefault(); items[0].click(); }
}

function dtSavePartsRow(row, wo, eid, isNew, addNext, showPrompt) {
  var get = function(n){ var el=row.querySelector('[name="'+n+'"]'); return el?el.value:''; };
  var date = get('transaction_date');
  var description = get('description');
  var qboItemId = get('qbo_item_id') || null;
  var type = get('transaction_type') || 'service';
  var isService = type === 'service';
  var billable = get('billable') !== 'false';
  var qty = parseFloat(get('qty'))||1;
  var cost = parseFloat(get('cost'));
  if (isNaN(cost)) cost = 0;
  var margin = parseFloat(get('margin'))||parseFloat(AppState.settings.default_margin||0.5);
  var sellEach = margin < 1 ? cost/(1-margin) : cost;
  var sellTotal = sellEach * qty;
  // Allow manual override of sell_total if user typed it
  var manualSell = parseFloat(get('sell_total'));
  if (!isNaN(manualSell) && manualSell > 0) { sellTotal = manualSell; sellEach = qty > 0 ? sellTotal/qty : sellEach; }
  if (!date||!description) { showToast('Fill in date and description'); return; }

  // Vendor and invoice number only apply to non-Service rows. On a Service row they are left exactly as stored.
  var existingEntry = eid ? AppState.lineItems.find(function(e){ return e.id===eid; }) : null;
  var vendorId = null, invNum = existingEntry ? existingEntry.invoice_number : null;
  if (!isService) {
    vendorId = get('vendor_id') || null;
    var typedVendor = get('vendor_name').trim();
    if (!vendorId && typedVendor) {
      var exact = (AppState.vendors || []).filter(function(v){ return v.name.toLowerCase() === typedVendor.toLowerCase(); });
      if (exact.length === 1) vendorId = exact[0].id;
      else { showToast('Pick the vendor from the list'); return; }
    }
    vendorId = permKeepVendor(vendorId, existingEntry); // v5.26.1
    invNum = get('invoice_number').trim() || null;
  }
  var descriptor = buildDescriptor(wo, invNum, description);
  var data = { work_order_id: wo.id, customer_id: wo.customer_id, transaction_date: date,
    transaction_type: type, description: description, qty: qty, cost: cost,
    margin: margin, sell_each: sellEach, sell_total: sellTotal, descriptor: descriptor,
    qbo_item_id: qboItemId, billable: billable, modified_by: AppState.userEmail };
  if (!isService) { data.vendor_id = vendorId; data.invoice_number = invNum; }
  if (isNew) data.created_by = AppState.userEmail;

  dtFlashSaving(row);
  var prom = isNew ? sb.post('line_items', data) : sb.patch('line_items', eid, data);
  prom.then(function(r) {
    if (r.ok) {
      var qboItem = AppState.qboItems.find(function(q){ return q.id===data.qbo_item_id; });
      var entry = isNew ? (r.data&&r.data[0]) : Object.assign({}, AppState.lineItems.find(function(e){return e.id===eid;})||{}, data);
      if (entry) {
        entry.qbo_items = qboItem ? {name: qboItem.name} : null;
        if (isNew) AppState.lineItems.push(entry);
        else { var idx=AppState.lineItems.findIndex(function(e){return e.id===eid;}); if(idx>=0) AppState.lineItems[idx]=entry; }
      }
      dtFlashSaved(row);
      if (typeof woNteRefresh === 'function') woNteRefresh(wo.id); // v5.11: live NTE bar and toast, one refresh per saved row
      if (typeof wocRefresh === 'function') wocRefresh(wo.id); // v5.12: CapEx bar follows spend too
      setTimeout(function() {
        var e2 = AppState.lineItems.find(function(e){return e.id===(isNew?(r.data&&r.data[0]&&r.data[0].id):eid);});
        if (e2) row.outerHTML = dtPartsReadRow(e2);
        dtRefreshSectionMeta('parts');
        delete AppState.projectedCache[wo.id];
          if (addNext) dtAddPartsRow();
          else if (showPrompt) dtShowAddAnotherPrompt('parts', wo);
      }, 600);
    } else { showToast('Error saving'); }
  });
}
