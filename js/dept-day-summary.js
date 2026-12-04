/* BMH — Reception → Charges: per-department day summary print (half an A4 sheet each, three columns; two departments per sheet).
 * Consultations are shown as counts only (paid / no-fee); investigations, surgeries, procedures and medicines are listed with the
 * patient's name and amount; money is split into Cash, UPI / card, cashless (ECHS / TPA) raised and pending dues.
 * One sheet per department, for reconciling with each doctor. Read-only: prints what the Charges screen already holds.
 * Off switch (this browser): localStorage.setItem('bmh_dept_day_print_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_dept_day_print_off') === '1') return; } catch (e) {}
  var DEPTS = [['ophtho', 'Ophthalmology', '👁️ Eye'], ['obg', 'Obstetrics & Gynaecology', '🤰 OBG'], ['psych', 'Neuropsychiatry', '🧠 Psych'], ['skin', 'Skin & Cosmetology', '💆 Skin']];
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function rs(n) { return '₹' + Math.round(Number(n || 0)).toLocaleString('en-IN'); }
  function toast(m, t) { try { showToast(m, t || 'i'); } catch (e) {} }
  function dk(v) { try { return normalizeDeptKeyForQueue(v || ''); } catch (e) { return String(v || '').toLowerCase(); } }
  function net(t) { try { return Number(getNetTransactionAmount(t)) || 0; } catch (e) { return Number(t.amount) || 0; } }
  function isIns(t) { try { return !!isInsuranceLikeMode(t.mode || t.ins || ''); } catch (e) { return /insur|tpa|echs|cghs|cashless/i.test(String(t.mode || '')); } }
  function cat(t) {
    if (t.type === 'due-payment') return 'balance';
    if (t.type === 'advance') return 'advance';
    if (typeof window.bmhTxnHead === 'function') {
      var h = t._head || window.bmhTxnHead(t);
      return h === 'consultation' ? 'consultation' : h === 'investigation' ? 'investigation' : h === 'surgery' ? 'surgery' : h === 'procedure' ? 'procedure' : h === 'medicine' ? 'medicine' : h === 'balance' ? 'balance' : h === 'advance' ? 'advance' : 'other';
    }
    try {
      if (transactionHasChargeCategory(t, 'surgery')) return 'surgery';
      if (transactionHasChargeCategory(t, 'diagnostic')) return 'investigation';
      if (transactionHasChargeCategory(t, 'consultation')) return 'consultation';
    } catch (e) {}
    return 'procedure';
  }
  function build(dept) {
    var day = (typeof todayKey === 'function') ? todayKey() : localDateKey(new Date());
    var centre = (typeof getCollectionViewCentre === 'function') ? getCollectionViewCentre() : '';
    var all = (bmhGetCollectionTransactionsForDate(centre, day) || []).filter(function (t) { return t && dk(t.dept) === dept && t.collected !== false; });
    all = all.filter(function (t) { return !(t.type === 'advance-adjustment' || t.source === 'advance-adjustment'); });
    var cashless = all.filter(isIns), paidRows = all.filter(function (t) { return !isIns(t); });
    var g = { consultation: [], investigation: [], surgery: [], procedure: [], medicine: [], other: [], balance: [], advance: [] };
    var split = typeof window.bmhSplitTxns === 'function' ? window.bmhSplitTxns(paidRows) : paidRows;
    split.forEach(function (t) { var c = cat(t); (g[c] || g.other).push(t); });
    var paidConsult = g.consultation.filter(function (t) { return net(t) > 0; }), freeConsult = g.consultation.filter(function (t) { return net(t) <= 0 && !(t._refundedAmount > 0); }), refConsult = g.consultation.filter(function (t) { return net(t) <= 0 && t._refundedAmount > 0; });
    var refunded = paidRows.filter(function (t) { return t._refundedAmount > 0; });
    var sum = function (a) { return a.reduce(function (s, t) { return s + net(t); }, 0); };
    var cash = sum(paidRows.filter(function (t) { return String(t.mode || '') === 'Cash'; }));
    var upi = sum(paidRows.filter(function (t) { return String(t.mode || '') !== 'Cash'; }));
    var pend = [];
    try { pend = (PAY_REQUESTS || []).filter(function (r) { return r && r.status === 'pending' && dk(getReceptionPayRequestDeptKey ? getReceptionPayRequestDeptKey(r) : r.dept) === dept && isTodayReceptionPayRequest(r, { centre: (typeof getEffectiveCentre === 'function' ? getEffectiveCentre() : centre), today: day }); }); } catch (e) { pend = []; }
    return { day: day, centre: centre, g: g, paidConsult: paidConsult, freeConsult: freeConsult, refConsult: refConsult, refunded: refunded, cashless: cashless, cash: cash, upi: upi, total: sum(paidRows), pend: pend, sum: sum };
  }
  function listBlock(title, rows) {
    if (!rows.length) return '';
    var tot = rows.reduce(function (s, t) { return s + net(t); }, 0);
    return '<div class="blk"><div class="bh"><span>' + esc(title) + ' (' + rows.length + ')</span><span>' + rs(tot) + '</span></div>'
      + rows.map(function (t) { return '<div class="ln"><span class="nm">' + esc(t.patient || t.patientName || '—') + '<i>' + esc(String(typeof window.bmhChargeLabel === 'function' ? window.bmhChargeLabel(t.service || t.for || '', t.dept) : (t.service || t.for || '')).replace(/^Balance payment — /, 'Balance: ')) + (t.billNo ? ' · ' + esc(t.billNo) : '') + '</i></span><span class="md">' + esc(t.mode || '') + '</span><span class="am">' + rs(net(t)) + '</span></div>'; }).join('') + '</div>';
  }
  // every change made today to a receipt of this department (deleted, amount / mode changed, marked not collected, refunds)
  function changesBlock(dept, centre) {
    if (typeof window.bmhMoneyChangesToday !== 'function') return '';
    var rows = window.bmhMoneyChangesToday(dept);
    // only this centre's changes (Chandigarh print = Chandigarh changes, Ropar print = Ropar changes); "BOTH" view keeps all
    var cKey = function (v) { try { return normalizeAppointmentCentreValue(v); } catch (e) { return String(v || '').toUpperCase(); } };
    var want = Array.isArray(centre) ? centre.map(cKey) : (centre ? [cKey(centre)] : []);
    if (want.length && want.every(function (c) { return c === 'CHD' || c === 'RPR'; })) rows = rows.filter(function (r) { return r && r.centre && want.indexOf(cKey(r.centre)) >= 0; });
    var tm = function (v) { var d = new Date(v); return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); };
    return '<div class="blk" style="margin-top:6px"><div class="bh"><span>Changes made to payments today (' + rows.length + ')</span><span></span></div>'
      + (rows.length ? rows.map(function (r) { return '<div class="ln"><span class="nm">' + esc(tm(r.at)) + ' · ' + esc(r.by || '—') + ' · ' + esc(r.patient || '—') + '<i>' + esc((r.what || []).join('; ')) + (r.service ? ' — ' + esc(r.service) : '') + '</i></span></div>'; }).join('')
        : '<div class="ln"><span class="nm" style="font-weight:400">No receipt was changed or deleted today.</span></div>')
      + '<div style="font-size:8px;color:#666;margin-top:2px">Every change to a receipt is recorded automatically with the login and time.</div></div>';
  }
  function hospName() {
    var hosp = 'Baweja Multispeciality Hospital';
    try { if (typeof getHospitalDetailValue === 'function') hosp = getHospitalDetailValue('Hospital Name', hosp); } catch (e) {}
    return hosp;
  }
  // One department's half of the sheet. Returns '' when the department has nothing today.
  function sectionHtml(dept) {
    var d = DEPTS.filter(function (x) { return x[0] === dept; })[0]; if (!d) return '';
    var b = build(dept);
    var nothing = !b.total && !b.cashless.length && !b.pend.length && !b.freeConsult.length;
    if (nothing) return '';
    var cTxt = Array.isArray(b.centre) ? b.centre.join(' + ') : String(b.centre || '');
    var dateTxt = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    var cashlessAmt = b.cashless.reduce(function (s, t) { return s + (Number(t.claimedAmount != null ? t.claimedAmount : t.amount) || 0); }, 0);
    var pendAmt = b.pend.reduce(function (s, r) { return s + (Number(r.amount) || 0); }, 0);
    return '<section class="half">'
      + '<div class="top"><h1>' + esc(d[1]) + ' — day summary</h1><span>' + esc(hospName()) + (cTxt ? ' · ' + esc(cTxt) : '') + ' · ' + esc(dateTxt) + '</span></div>'
      + '<div class="money"><div><span>Cash</span><b>' + rs(b.cash) + '</b></div><div><span>UPI / card</span><b>' + rs(b.upi) + '</b></div><div><span>Cashless raised</span><b>' + rs(cashlessAmt) + '</b></div><div><span>Pending dues</span><b>' + rs(pendAmt) + '</b></div><div class="tt"><span>Total collected</span><b>' + rs(b.total) + '</b></div></div>'
      + '<div class="cols">'
      + '<div class="blk"><div class="bh"><span>Consultations</span><span>' + rs(b.sum(b.paidConsult)) + '</span></div>'
      + '<div class="kv"><span>Paid consultations</span><b>' + b.paidConsult.length + '</b></div><div class="kv"><span>Unpaid / no-fee consultations</span><b>' + b.freeConsult.length + '</b></div>' + (b.refConsult.length ? '<div class="kv"><span>Consultation fee refunded</span><b>' + b.refConsult.length + '</b></div>' : '') + '</div>'
      + listBlock('Investigations', b.g.investigation) + listBlock('Surgeries', b.g.surgery) + listBlock('Procedures', b.g.procedure) + listBlock('Medicines', b.g.medicine) + listBlock('Other charges', b.g.other) + listBlock('Balance payments', b.g.balance) + listBlock('Advances', b.g.advance)
      + (b.refunded.length ? '<div class="blk"><div class="bh"><span>Refunds / discounts given back (' + b.refunded.length + ')</span><span>− ' + rs(b.refunded.reduce(function (s, t) { return s + Number(t._refundedAmount || 0); }, 0)) + '</span></div>' + b.refunded.map(function (t) { return '<div class="ln"><span class="nm">' + esc(t.patient || '—') + '<i>' + esc((t._refundNotes || []).join('; ')) + '</i></span><span class="md">' + esc(t.mode || '') + '</span><span class="am">− ' + rs(t._refundedAmount) + '</span></div>'; }).join('') + '</div>' : '')
      + (b.cashless.length ? '<div class="blk"><div class="bh"><span>Cashless — ECHS / TPA raised (' + b.cashless.length + ')</span><span>' + rs(cashlessAmt) + '</span></div>' + b.cashless.map(function (t) { return '<div class="ln"><span class="nm">' + esc(t.patient || '—') + '<i>' + esc(t.service || t.for || '') + '</i></span><span class="md">' + esc(t.ins || t.mode || '') + '</span><span class="am">' + rs(t.claimedAmount != null ? t.claimedAmount : t.amount) + '</span></div>'; }).join('') + '</div>' : '')
      + (b.pend.length ? '<div class="blk"><div class="bh"><span>Pending dues (' + b.pend.length + ')</span><span>' + rs(pendAmt) + '</span></div>' + b.pend.map(function (r) { return '<div class="ln"><span class="nm">' + esc(r.patient || '—') + '<i>' + esc(r.for || '') + '</i></span><span class="am">' + rs(r.amount) + '</span></div>'; }).join('') + '</div>' : '')
      + changesBlock(dept, b.centre)
      + '</div>'
      + '<div class="sig"><span>Reception</span><span>Doctor</span></div></section>';
  }
  // Rough size of a department's half (lines); about 115 lines fit in half an A4 page with 3 columns.
  var HALF_LINES = 115;
  function sizeOf(dept) {
    try {
      var b = build(dept);
      if (!b.total && !b.cashless.length && !b.pend.length && !b.freeConsult.length) return 0;
      var n = 3, blocks = 1;
      ['investigation', 'surgery', 'procedure', 'medicine', 'other', 'balance', 'advance'].forEach(function (k) { if (b.g[k].length) { blocks++; n += b.g[k].length * 2; } });
      [b.refunded, b.cashless, b.pend].forEach(function (a) { if (a.length) { blocks++; n += a.length * 2; } });
      var ch = typeof window.bmhMoneyChangesToday === 'function' ? (window.bmhMoneyChangesToday(dept) || []).length : 0;
      return n + blocks * 2 + 3 + Math.max(1, ch) * 2;
    } catch (e) { return 0; }
  }
  var CSS = '@page{size:A4 portrait;margin:5mm 6mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;font-size:9px;color:#111;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '.half{min-height:141mm;padding:0 0 3mm;break-inside:avoid;page-break-inside:avoid;display:flex;flex-direction:column}'
    + '.half + .half{border-top:1px dashed #888;padding-top:3mm}'
    + '.top{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1.5px solid #111;padding-bottom:2px;margin-bottom:4px}h1{font-size:12.5px;margin:0}.top span{font-size:9px;color:#444}'
    + '.money{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-bottom:5px}.money div{border:1px solid #999;border-radius:4px;padding:3px 4px;text-align:center}.money b{display:block;font-size:12px}.money span{font-size:7px;text-transform:uppercase;letter-spacing:.3px;color:#444}.money .tt{border:1.5px solid #111;background:#f2f2f2}'
    + '.cols{column-count:3;column-gap:6px;flex:1}.blk{break-inside:avoid;margin-bottom:5px;border:1px solid #bbb;border-radius:4px;padding:3px 4px}.bh{display:flex;justify-content:space-between;font-weight:900;font-size:9.5px;border-bottom:1px solid #bbb;padding-bottom:2px;margin-bottom:2px}'
    + '.ln{display:flex;gap:4px;align-items:baseline;padding:1px 0;border-bottom:1px dotted #ddd}.ln:last-child{border-bottom:0}.nm{flex:1;min-width:0;font-weight:700}.nm i{display:block;font-weight:400;font-style:normal;color:#444;font-size:8px}.md{font-size:7.5px;color:#444;white-space:nowrap}.am{font-weight:800;white-space:nowrap}'
    + '.kv{display:flex;justify-content:space-between;padding:1px 0}.sig{margin-top:auto;padding-top:8px;display:flex;justify-content:space-between;font-size:8.5px;color:#444}.sig span{border-top:1px solid #777;padding-top:2px;min-width:30%;text-align:center}';
  function printDepts(list) {
    var parts = [], empty = [];
    list.forEach(function (dept) {
      var h = '';
      try { h = sectionHtml(dept); } catch (e) { toast('Could not build the summary: ' + (e && e.message || 'error'), 'w'); }
      if (h) parts.push(h); else empty.push((DEPTS.filter(function (x) { return x[0] === dept; })[0] || [])[1] || dept);
    });
    if (!parts.length) { toast('No charges today for ' + empty.join(', '), 'i'); return; }
    if (empty.length) toast('Left out (no charges today): ' + empty.join(', '), 'i');
    var html = '<!doctype html><html><head><meta charset="utf-8"><title>Department day summary</title><style>' + CSS + '</style></head><body>' + parts.join('') + '</body></html>';
    var w = window.open('', '_blank', 'width=820,height=1000'); if (!w) { toast('Allow pop-ups to print', 'w'); return; }
    w.document.write(html); w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 400);
  }
  // Single button: prints that department plus any others ticked in the bar.
  window.bmhPrintDeptDaySummary = function (dept) {
    var ticked = Array.prototype.slice.call(document.querySelectorAll('#ddp-bar input[data-dept]:checked')).map(function (x) { return x.getAttribute('data-dept'); });
    var list = [dept].concat(ticked.filter(function (x) { return x !== dept; }));
    printDepts(DEPTS.map(function (x) { return x[0]; }).filter(function (k) { return list.indexOf(k) >= 0; }));
  };
  window.bmhPrintDeptDaySummaryList = function (csv) { printDepts(String(csv || '').split(',').filter(Boolean)); };
  window.bmhPrintDeptDayTicked = function () {
    var ticked = Array.prototype.slice.call(document.querySelectorAll('#ddp-bar input[data-dept]:checked')).map(function (x) { return x.getAttribute('data-dept'); });
    if (!ticked.length) { toast('Tick the departments to print together', 'w'); return; }
    printDepts(ticked);
  };
  // Pairs that fit on one A4 sheet today (each department within its half).
  function suggestion() {
    var have = DEPTS.map(function (d) { return { k: d[0], n: sizeOf(d[0]), lab: d[2] }; }).filter(function (x) { return x.n > 0; });
    if (!have.length) return '';
    var fits = have.filter(function (x) { return x.n <= HALF_LINES; }).sort(function (a, b) { return a.n - b.n; });
    var big = have.filter(function (x) { return x.n > HALF_LINES; });
    var pairs = [];
    while (fits.length >= 2) { var a = fits.shift(), b = fits.pop(); pairs.push([a, b]); }
    var link = function (arr) { return '<a href="#" style="color:var(--bmh-blue);text-decoration:underline;margin-right:8px" onclick="event.preventDefault();bmhPrintDeptDaySummaryList(\'' + arr.map(function (x) { return x.k; }).join(',') + '\')">' + arr.map(function (x) { return x.lab; }).join(' + ') + '</a>'; };
    return '💡 Fits on one A4 sheet today: ' + (pairs.length ? pairs.map(link).join('') : '—')
      + (fits.length ? ' · single: ' + link(fits) : '')
      + (big.length ? ' · needs a full page: ' + big.map(function (x) { return x.lab; }).join(', ') : '');
  }
  function refreshHint() {
    var h = document.getElementById('ddp-hint'); if (!h) return;
    h.innerHTML = suggestion();
  }
  // buttons on the Charges tab, next to the existing print buttons
  function addButtons() {
    if (document.getElementById('ddp-bar')) { refreshHint(); return; }
    var host = document.getElementById('rc-dept-collection'); if (!host || !host.parentNode) return;
    var bar = document.createElement('div'); bar.id = 'ddp-bar';
    bar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:10px 0 2px;font-size:10px;font-weight:800;color:var(--g1)';
    bar.innerHTML = '<span style="text-transform:uppercase;letter-spacing:.5px">🖨️ Department summary (2 per A4 sheet):</span>'
      + DEPTS.map(function (d) { return '<span style="display:inline-flex;align-items:center;gap:3px;border:1px solid var(--g4,#ddd);border-radius:999px;padding:1px 3px 1px 7px"><input type="checkbox" data-dept="' + d[0] + '" title="Print together with another department" style="width:13px;height:13px;margin:0"><button type="button" class="btn btn-xs btn-outline" style="border:none" onclick="bmhPrintDeptDaySummary(\'' + d[0] + '\')">' + d[2] + '</button></span>'; }).join('')
      + '<button type="button" class="btn btn-xs btn-blue" onclick="bmhPrintDeptDayTicked()">🖨️ Print ticked together</button>'
      + '<div id="ddp-hint" style="flex-basis:100%;font-weight:600;font-size:10.5px;margin-top:2px"></div>';
    host.parentNode.insertBefore(bar, host.nextSibling);
    bar.addEventListener('mouseenter', refreshHint);
    refreshHint();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButtons); else addButtons();
  setTimeout(addButtons, 3000);
  setInterval(function () { try { if (document.getElementById('ddp-bar') && document.getElementById('ddp-bar').offsetParent) refreshHint(); } catch (e) {} }, 60000);
})();
