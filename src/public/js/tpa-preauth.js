/* BMH — TPA / Cashless: "+ New Pre-auth", and the eye on a claim.
 * • "+ New Pre-auth" (TPA page, and "+ Add cashless / TPA / ECHS case" in Practice Growth) opens the same form as
 *   clicking a patient's name, with three extra fields on top: the patient (search by BMSH ID, name or phone),
 *   the insurer / scheme, and the claim date — which can be an earlier date, to enter past cases.
 *   Saving creates the claim; it then shows in TPA / Cashless dues like any other.
 * • Eye: Right / Left / Both buttons (click to correct). When empty it is filled from the patient's OT entry
 *   nearest to the claim date; the procedure is filled the same way when empty.
 */
(function () {
  'use strict';
  var DRAFT_ID = 'NEWPREAUTH';
  var draft = null, lookup = false, eyeTouched = false, autoProc = '';
  var INSURERS = ['ECHS', 'CGHS', 'PMJAY / Ayushman', 'Star Health', 'Bajaj Allianz', 'HDFC Ergo', 'ICICI Lombard', 'Niva Bupa', 'Care Health', 'Tata AIG', 'SBI General', 'United India', 'New India Assurance', 'National Insurance', 'Oriental Insurance', 'Medi Assist', 'Paramount', 'Vidal Health', 'Heritage', 'Raksha', 'FHPL', 'MD India', 'Health India', 'Aditya Birla', 'Manipal Cigna', 'Go Digit'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function today() { try { return todayKey(); } catch (e) { return new Date().toISOString().slice(0, 10); } }
  function dayOf(v) { try { return localDateKey(v); } catch (e) { return String(v || '').slice(0, 10); } }
  function pts() { try { return PATIENTS || []; } catch (e) { return []; } }
  function ots() { try { return OT_CASES || []; } catch (e) { return []; } }
  function toast(m, t) { try { showToast(m, t || 'i'); } catch (e) {} }
  function eyeOf(v) {
    var s = String(v || '').toLowerCase();
    if (/both|\bou\b|bilateral|b\/e/.test(s)) return 'Both Eyes';
    if (/right|\bod\b|\bre\b|r\/e/.test(s)) return 'Right Eye';
    if (/left|\bos\b|\ble\b|l\/e/.test(s)) return 'Left Eye';
    return '';
  }

  // OT entry for this patient nearest to the given day
  function nearestOt(bmhId, day) {
    var t0 = Date.parse((day || today()) + 'T12:00:00');
    var best = null, bestGap = Infinity;
    ots().forEach(function (c) {
      if (!c || String(c.bmhId || '') !== String(bmhId || '')) return;
      if (String(c.status || '').toLowerCase() === 'cancelled') return;
      var d = Date.parse(String(c.date || c.scheduledDate || c.otDate || c.completedAt || c.createdAt || '').slice(0, 10) + 'T12:00:00');
      if (!d) return;
      var gap = Math.abs(d - t0);
      if (gap < bestGap) { bestGap = gap; best = c; }
    });
    if (!best) return null;
    var n = best; try { n = normalizeOTCaseRecord(best) || best; } catch (e) {}
    return { eye: eyeOf(n.eye || n.site || best.eye || best.site || n.procedure), procedure: String(n.procedure || best.procedure || '').trim(), day: String(best.date || '').slice(0, 10) };
  }

  // ── eye buttons on the claim form ─────────────────────────────────────────
  function paintEye(val) {
    var host = document.getElementById('tpa-eye-chips'); if (!host) return;
    [].forEach.call(host.querySelectorAll('button'), function (b) {
      var on = b.getAttribute('data-eye') === val;
      b.style.background = on ? 'var(--bmh-blue,#1A3C6E)' : '#fff';
      b.style.color = on ? '#fff' : 'var(--bmh-blue,#1A3C6E)';
    });
  }
  window.bmhTpaSetEye = function (val) {
    var inp = document.getElementById('tpa-eye'); if (!inp) return;
    eyeTouched = true;
    inp.value = inp.value === val ? '' : val;
    paintEye(inp.value);
  };
  function eyeChips(pr) {
    var inp = document.getElementById('tpa-eye'); if (!inp || inp.type === 'hidden' || inp.readOnly) return;
    var day = dayOf(pr && (pr.date || pr.createdAt)) || today();
    var note = '';
    if (pr && pr._draft && inp.value.trim()) { var o0 = nearestOt(pr.bmhId, day); if (o0 && o0.eye === eyeOf(inp.value)) note = 'From OT entry of ' + o0.day; }
    if (!inp.value.trim()) {
      var ot = nearestOt(pr && pr.bmhId, day);
      if (ot && ot.eye) { inp.value = ot.eye; note = 'From OT entry of ' + ot.day; }
      var proc = document.getElementById('tpa-procedure-name');
      if (ot && ot.procedure && proc && !proc.value.trim()) proc.value = ot.procedure;
    }
    inp.value = eyeOf(inp.value) || inp.value;
    var wrap = document.createElement('div');
    wrap.innerHTML = '<div id="tpa-eye-chips" style="display:flex;gap:5px;flex-wrap:wrap">'
      + ['Right Eye', 'Left Eye', 'Both Eyes'].map(function (v) { return '<button type="button" data-eye="' + v + '" onclick="bmhTpaSetEye(\'' + v + '\')" style="border:1.5px solid var(--bmh-blue,#1A3C6E);border-radius:14px;padding:5px 10px;font-size:11.5px;font-weight:800;cursor:pointer;background:#fff;color:var(--bmh-blue,#1A3C6E)">' + v.replace(' Eyes', '').replace(' Eye', '') + '</button>'; }).join('')
      + '</div><div id="tpa-eye-note" style="font-size:9.5px;color:var(--g1);margin-top:2px">' + esc(note) + '</div>';
    inp.type = 'hidden';
    inp.parentNode.appendChild(wrap);
    paintEye(inp.value);
  }

  // ── wrap the existing claim form ──────────────────────────────────────────
  function wrapAll() {
    if (typeof window.getDisplayTpaClaims === 'function' && !window.getDisplayTpaClaims.__pa) {
      var g = window.getDisplayTpaClaims;
      window.getDisplayTpaClaims = function () { var r = g.apply(this, arguments) || []; if (lookup && draft) r = r.concat([draft]); return r; };
      window.getDisplayTpaClaims.__pa = true;
    }
    if (typeof window.openTPACaseDetail === 'function' && !window.openTPACaseDetail.__pa) {
      var o = window.openTPACaseDetail;
      window.openTPACaseDetail = function (prId) {
        var isDraft = prId === DRAFT_ID;
        lookup = isDraft;
        var r;
        try { r = o.apply(this, arguments); } finally { lookup = false; }
        try {
          eyeTouched = false;
          var pr = isDraft ? draft : (window.getDisplayTpaClaims() || []).find(function (x) { return x && x.id === prId; });
          eyeChips(pr || {});
          if (isDraft) draftHeader();
        } catch (e) { console.warn('[tpa-preauth]', e); }
        return r;
      };
      window.openTPACaseDetail.__pa = true;
    }
    return !!(window.getDisplayTpaClaims && window.getDisplayTpaClaims.__pa && window.openTPACaseDetail && window.openTPACaseDetail.__pa);
  }

  // ── + New Pre-auth ────────────────────────────────────────────────────────
  function searchHtml(prefill) {
    return '<div style="font-size:15px;font-weight:900;color:#1A3C6E;margin-bottom:8px">+ New pre-auth / cashless case</div>'
      + '<div class="form-group" style="margin:0 0 6px"><label class="fl">Patient — BMSH ID, name or phone</label><input type="search" id="tpa-new-q" autocomplete="off" placeholder="e.g. BMSH-49386, Surinder Kaur or 98xxxxxxxx" oninput="bmhTpaNewSearch(this.value)" value="' + esc(prefill || '') + '"></div>'
      + '<div id="tpa-new-results" style="max-height:300px;overflow:auto"></div>'
      + '<div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn btn-outline btn-sm" onclick="closeTPACaseDetail()">Close</button></div>';
  }
  window.bmhOpenNewPreAuth = function (opts) {
    opts = opts || {};
    wrapAll();
    draft = null;
    window._bmhPreAuthOpts = opts;
    var wrap = document.getElementById('tpa-case-detail'); if (!wrap) { toast('TPA form not available on this screen', 'w'); return; }
    wrap.innerHTML = searchHtml(opts.q);
    try { openM('m-tpa-case'); } catch (e) {}
    setTimeout(function () { var q = document.getElementById('tpa-new-q'); if (q) { q.focus(); if (q.value) window.bmhTpaNewSearch(q.value); } }, 60);
  };
  var seq = 0;
  window.bmhTpaNewSearch = function (q) {
    var host = document.getElementById('tpa-new-results'); if (!host) return;
    q = String(q || '').trim();
    if (q.length < 2) { host.innerHTML = ''; return; }
    var ql = q.toLowerCase(), digits = q.replace(/\D/g, '');
    var idLike = /^bmsh/i.test(q) || /^\d{3,}$/.test(q) && digits.length < 8;
    var hits = pts().filter(function (p) {
      if (!p || !p.bmhId) return false;
      var id = String(p.bmhId).toLowerCase();
      if (id.indexOf(ql) !== -1 || (idLike && digits && id.replace(/\D/g, '') === digits)) return true;
      if (digits.length >= 5 && String(p.mob || p.mobile || p.phone || '').replace(/\D/g, '').indexOf(digits) !== -1) return true;
      return ql.split(/\s+/).every(function (w) { return String(p.name || '').toLowerCase().indexOf(w) !== -1; });
    }).slice(0, 12);
    var my = ++seq;
    var paint = function (list) {
      if (my !== seq) return;
      host.innerHTML = list.length ? list.map(function (p) {
        return '<div onclick="bmhTpaNewPick(\'' + esc(p.bmhId) + '\')" style="display:flex;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--g5);border-radius:8px;margin-bottom:5px;cursor:pointer;background:#fff">'
          + '<div><div style="font-weight:800;font-size:13px">' + esc(p.name || '—') + '</div><div style="font-size:10.5px;color:var(--g1)"><span style="font-family:var(--mono);color:var(--bmh-teal)">' + esc(p.bmhId) + '</span> · ' + esc(p.mob || p.mobile || '') + (p.age ? ' · ' + esc(p.age) + 'y' : '') + (p.centre ? ' · ' + esc(p.centre) : '') + '</div></div>'
          + (p.ins ? '<span class="badge bd-blue" style="align-self:center">' + esc(p.ins) + '</span>' : '') + '</div>';
      }).join('') : '<div style="padding:10px;color:var(--g1);font-size:12px">No patient found. Type the full BMSH ID (e.g. BMSH-49386) to look it up.</div>';
    };
    paint(hits);
    // a full BMSH ID that is not in this computer's list: read that one patient
    var m = q.match(/bmsh-?\s*(\d+)/i);
    if (!hits.length && m && window.FBDB) {
      var id = 'BMSH-' + m[1];
      window.FBDB.ref('patients/' + id).once('value').then(function (s) {
        var v = s.val(); if (!v) return;
        v.bmhId = v.bmhId || id;
        window._bmhPreAuthFetched = window._bmhPreAuthFetched || {}; window._bmhPreAuthFetched[id] = v;
        paint([v]);
      }).catch(function () {});
    }
  };
  function findPt(id) {
    return pts().find(function (p) { return p && p.bmhId === id; }) || (window._bmhPreAuthFetched || {})[id] || null;
  }
  window.bmhTpaNewPick = function (bmhId) {
    var p = findPt(bmhId); if (!p) return;
    var opts = window._bmhPreAuthOpts || {};
    var day = opts.date && opts.date <= today() ? opts.date : today();
    var dept = 'ophtho'; try { dept = normalizeQueueDeptForUser(p.dept || 'ophtho') || 'ophtho'; } catch (e) {}
    var ins = opts.ins || (p.ins && String(p.ins).trim()) || 'ECHS';
    draft = {
      id: DRAFT_ID, _synthetic: false, _draft: true,
      patient: p.name || '', bmhId: p.bmhId, dept: dept, centre: p.centre || '',
      ins: ins, mode: 'Insurance/TPA', policy: p.policy || '',
      date: new Date(day + 'T10:00:00').toISOString(), status: 'pending', amount: 0,
      for: 'Cashless / TPA case', from: 'TPA pre-auth'
    };
    var ot = nearestOt(p.bmhId, day);
    if (ot) { if (ot.procedure) { draft.procedure = ot.procedure; autoProc = ot.procedure; } if (ot.eye) draft.eye = ot.eye; }
    window.openTPACaseDetail(DRAFT_ID);
  };
  function draftHeader() {
    var wrap = document.getElementById('tpa-case-detail'); if (!wrap || !draft) return;
    var day = dayOf(draft.date);
    var head = document.createElement('div');
    head.innerHTML = '<div style="font-size:15px;font-weight:900;color:#1A3C6E;margin-bottom:8px">+ New pre-auth / cashless case <a href="javascript:void(0)" onclick="bmhOpenNewPreAuth(window._bmhPreAuthOpts)" style="font-size:11px;font-weight:700;margin-left:8px">change patient</a></div>'
      + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;padding:10px;border:1.5px solid rgba(26,60,110,.25);border-radius:10px;background:rgba(26,60,110,.04)">'
      + '<div class="form-group" style="margin:0"><label class="fl">Insurer / scheme</label><input type="text" id="tpa-new-ins" list="tpa-new-ins-list" value="' + esc(draft.ins) + '"><datalist id="tpa-new-ins-list">' + INSURERS.map(function (x) { return '<option value="' + esc(x) + '"></option>'; }).join('') + '</datalist></div>'
      + '<div class="form-group" style="margin:0"><label class="fl">Claim / pre-auth date</label><input type="date" id="tpa-new-date" max="' + today() + '" value="' + esc(day) + '" onchange="bmhTpaNewDate(this.value)"></div>'
      + '</div>';
    wrap.insertBefore(head, wrap.firstChild);
    // Save → create the claim
    [].forEach.call(wrap.querySelectorAll('button'), function (b) {
      if (/saveTPAReceipt/.test(b.getAttribute('onclick') || '')) { b.setAttribute('onclick', 'bmhSaveNewPreAuth()'); b.textContent = '💾 Save new case'; }
      if (/deleteTPACase/.test(b.getAttribute('onclick') || '')) b.remove();
    });
  }
  // a different claim date: the eye / procedure follow the OT entry nearest to it (unless the eye was clicked)
  window.bmhTpaNewDate = function (day) {
    if (!draft || !day) return;
    draft.date = new Date(day + 'T10:00:00').toISOString();
    var ot = nearestOt(draft.bmhId, day);
    var inp = document.getElementById('tpa-eye');
    if (ot && ot.eye && inp && !eyeTouched) { inp.value = ot.eye; paintEye(ot.eye); var n = document.getElementById('tpa-eye-note'); if (n) n.textContent = 'From OT entry of ' + ot.day; }
    var proc = document.getElementById('tpa-procedure-name');
    if (ot && ot.procedure && proc && (!proc.value.trim() || proc.value === autoProc)) { proc.value = ot.procedure; autoProc = ot.procedure; }
  };
  window.bmhSaveNewPreAuth = function () {
    if (!draft) return;
    var ins = String((document.getElementById('tpa-new-ins') || {}).value || '').trim();
    var day = String((document.getElementById('tpa-new-date') || {}).value || '').trim();
    if (!ins) { toast('Enter the insurer / scheme (e.g. ECHS)', 'w'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today()) { toast('Choose a claim date (today or earlier)', 'w'); return; }
    var claimed = Number((document.getElementById('tpa-claimed-amt') || {}).value || 0);
    if (!(claimed > 0)) { toast('Enter the claimed amount', 'w'); return; }
    draft.ins = ins;
    draft.date = new Date(day + 'T10:00:00').toISOString();
    draft.createdAt = new Date().toISOString();
    try { draft.createdBy = CURRENT_USER && CURRENT_USER.name || ''; } catch (e) {}
    try { if (!draft.centre) draft.centre = (CURRENT_USER && CURRENT_USER.centre) || 'RPR'; } catch (e) {}
    var d = draft;
    delete d._draft;
    lookup = true;
    try { window.saveTPAReceipt(DRAFT_ID); } finally { lookup = false; draft = null; }
    // the patient's registration shows the scheme too
    try { var p = findPt(d.bmhId); if (p && !p.ins) { p.ins = ins; fbUpdate && fbUpdate('patients/' + d.bmhId, { ins: ins }); } } catch (e) {}
    try { if (window.bmhPracticeGrowth && typeof window.bmhPracticeGrowth.refresh === 'function' && document.getElementById('rep-growth-result')) { /* the figures pick it up on the next Show report */ } } catch (e) {}
  };

  // ── buttons: TPA page and Practice Growth ─────────────────────────────────
  function wireButtons() {
    [].forEach.call(document.querySelectorAll('#pg-tpa button'), function (b) {
      if (/New pre-auth form opened/.test(b.getAttribute('onclick') || '')) b.setAttribute('onclick', 'bmhOpenNewPreAuth()');
    });
    var bar = document.getElementById('rep-growth-lockbar');
    if (bar && !document.getElementById('pg-add-cashless')) {
      var btn = document.createElement('div');
      btn.id = 'pg-add-cashless';
      btn.style.cssText = 'text-align:right;margin:0 0 8px';
      btn.innerHTML = '<button type="button" class="btn btn-gold btn-sm" onclick="bmhOpenNewPreAuth()">+ Add cashless / TPA / ECHS case</button>';
      bar.parentNode.insertBefore(btn, bar.nextSibling);
    }
  }
  var tries = 0;
  (function boot() { var ok = wrapAll(); wireButtons(); if (++tries < 60 && !ok) setTimeout(boot, 1000); })();
  setInterval(wireButtons, 3000);
})();
