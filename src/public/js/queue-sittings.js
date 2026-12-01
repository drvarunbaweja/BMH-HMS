/* BMH — Sittings in My Patient Queue (v7.9, Dr Varun 1 Dec 2026).
 * A patient whose charges TODAY include a procedure done in sittings (IPL, laser hair reduction, PRP, peels,
 * hydrafacial, microneedling, Q-switch / carbon laser, mesotherapy; eye: PRP / retinal laser) — added by reception
 * in charges, or sent to reception by the doctor — shows, beside the name in the queue:
 *     line 1  the procedure name (bold, like the patient name)
 *     line 2  green lights for sittings done + "3 of 4 today · next 31 Dec"
 *     line 3  ✏️ Name / sittings / gap
 * "✏️ Name / sittings / gap" opens a box to change the name (picked from that department's charges), the planned
 * sittings, the gap in days and sittings done elsewhere / not charged ("add by hand"). It also tells the doctor that
 * the next sitting is booked automatically.
 * Sittings done = the different days the same kind of procedure was charged to the patient in this department (a
 * break of more than 4 gaps, at least 120 days, starts a new course), plus any added by hand.
 * After today's sitting, the next one is booked once in that department's appointments (same doctor and centre,
 * today + gap, Sunday moves to Monday). If the gap is changed later, that booked appointment moves with it.
 * Stored at sittingPlans/<bmhId>__<dept>__<kind>: { name, planned, gap, extra, booked: { <sittingNo>: appointmentId } }.
 * Off switch (this browser): localStorage.setItem('bmh_queue_sittings_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_queue_sittings_off') === '1') return; } catch (e) {}

  var FAMS = [
    ['ipl', /\bipl\b|intense\s*pulsed/i, 'IPL'], ['lhr', /laser\s*hair|hair\s*(reduction|removal)|\blhr\b/i, 'Laser Hair Reduction'],
    ['peel', /\bpeel/i, 'Chemical Peel'], ['prp', /\bprp\b|platelet\s*rich|\bgfc\b|pan\s*retinal|panretinal|retinal\s*laser/i, 'PRP'],
    ['hydra', /hydra\s*facial/i, 'Hydrafacial'], ['mneedle', /micro\s*needl|derma\s*pen|derma\s*roll|\bmnrf\b/i, 'Microneedling'],
    ['qsw', /q[\s-]*switch|carbon\s*(laser|peel)|tattoo\s*removal|laser\s*toning/i, 'Q-switch laser'], ['meso', /meso\s*therap/i, 'Mesotherapy']
  ];
  var DEPT_LABEL = { ophtho: 'Eye', obg: 'OBG', psych: 'Neuropsychiatry', skin: 'Skin' };
  var CHARGE_CATS = { ophtho: /^eye/i, obg: /^obg/i, psych: /^psych/i, skin: /^skin/i };

  function famRx(name) { var t = String(name || ''); for (var i = 0; i < FAMS.length; i++) if (FAMS[i][1].test(t)) return FAMS[i][0]; return ''; }
  // 🔁 Sittings tick in Settings → Charges: a ticked item counts as sittings, an unticked one (sittings:false) never does
  function chargeRowsAll() { try { var w = window.CHARGES_DATA, l = (typeof CHARGES_DATA !== 'undefined') ? CHARGES_DATA : null; return (Array.isArray(l) && (!Array.isArray(w) || l.length >= w.length) ? l : w) || []; } catch (e) { return window.CHARGES_DATA || []; } }
  function norm(t) { return String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  var flagCache = { n: -1, sig: '', map: {} };
  function flags() {
    var rows = chargeRowsAll(), sig = rows.length + ':' + rows.filter(function (r) { return r && r.sittings != null; }).length;
    if (flagCache.sig === sig) return flagCache.map;
    var m = {}; rows.forEach(function (r) { if (r && r.name && r.sittings != null) m[norm(r.name)] = r.sittings === true; });
    flagCache = { sig: sig, map: m }; return m;
  }
  function slug(t) { return norm(t).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'x'; }
  function famOf(name) {
    var n = norm(name), m = flags(), hit = null, hitName = '';
    if (Object.prototype.hasOwnProperty.call(m, n)) { hit = m[n]; hitName = n; }
    else Object.keys(m).forEach(function (k) { if (k.length >= 3 && n.indexOf(k) === 0 && k.length > hitName.length) { hit = m[k]; hitName = k; } });
    if (hit === false) return '';
    var rx = famRx(name);
    if (rx) return rx;
    return hit === true ? 'c_' + slug(hitName) : '';
  }
  window.bmhChargeNeedsSittings = function (row) { if (!row) return false; if (row.sittings === true) return true; if (row.sittings === false) return false; return !!famRx(row.name); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dk(d) { try { return normalizeDeptKeyForQueue(d || ''); } catch (e) { return String(d || '').toLowerCase(); } }
  function dayKey(v) { if (!v) return ''; try { var k = localDateKey(v); if (k) return k; } catch (e) {} var m = String(v).match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : ''; }
  function today() { try { return todayKey(); } catch (e) { return dayKey(new Date()); } }
  function addDays(day, n) { var d = new Date(day + 'T09:00:00'); d.setDate(d.getDate() + n); return dayKey(d); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T09:00:00') - new Date(a + 'T09:00:00')) / 86400000); }
  function notSunday(day) { var d = new Date(day + 'T09:00:00'); if (d.getDay() === 0) d.setDate(d.getDate() + 1); return dayKey(d); }
  function fmt(day) { try { return new Date(day + 'T09:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); } catch (e) { return day; } }
  function fmtLong(day) { try { return new Date(day + 'T09:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); } catch (e) { return day; } }
  function idPart(id) { return String(id || '').replace(/[^A-Za-z0-9-]/g, ''); }
  function planKey(bmhId, dept, fam) { return idPart(bmhId) + '__' + dept + '__' + fam; }
  function me() { try { return CURRENT_USER || window.CURRENT_USER || null; } catch (e) { return window.CURRENT_USER || null; } }
  function db() { return window.FBDB || null; }
  // same time of day as today's visit, within 10 AM – 5 PM; otherwise 10 AM (then the next free slot for the doctor)
  function preferredSlot(date) {
    var n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    if (m < 600 || m > 1020) return '10:00 AM';
    try { return getNearestAppointmentSlot(date); } catch (e) { return '10:00 AM'; }
  }
  function defaults(dept, fam) { return dept === 'ophtho' && fam === 'prp' ? { planned: 3, gap: 14 } : { planned: 4, gap: 30 }; }

  // ── the patient's charges (in memory, or fetched once for this patient) ──
  var fetched = {}, plans = {}, planAsked = {};
  // fetched again only when the queue row changes (new charge, payment, purpose …) or after 10 minutes
  function chargeLines(bmhId, sig) {
    var all = window.BMH_PATIENT_CHARGES || {}, ls = all[bmhId];
    var f = fetched[bmhId];
    if (f && f.v && (!ls || f.v.length > (Array.isArray(ls) ? ls.length : Object.keys(ls || {}).length))) ls = f.v;
    var stale = !f || (!f.busy && (f.sig !== sig || Date.now() - f.at > 600000));
    if (stale && db()) {
      var prevV = f ? f.v : null;
      fetched[bmhId] = { at: Date.now(), busy: true, v: prevV, sig: sig };
      db().ref('financials/patientCharges/' + bmhId).once('value').then(function (snap) {
        var v = snap.val(), arr = Array.isArray(v) ? v.filter(Boolean) : Object.values(v || {});
        fetched[bmhId] = { at: Date.now(), v: arr, sig: sig };
        if (!prevV || JSON.stringify(prevV).length !== JSON.stringify(arr).length) redraw();
      }).catch(function () { fetched[bmhId] = { at: Date.now(), v: prevV, sig: sig }; });
    }
    return Array.isArray(ls) ? ls : Object.values(ls || {});
  }
  function plan(key) {
    if (!planAsked[key] && db()) {
      planAsked[key] = 1;
      db().ref('sittingPlans/' + key).on('value', function (s) { plans[key] = s.val() || {}; redraw(); }, function () {});
    }
    return plans[key] || null;
  }

  // sittings for this queue row (or null)
  function sittingsFor(p) {
    if (!p || !p.bmhId) return null;
    var dept = dk(p.dept || p.department || ''); if (!dept) return null;
    var sig = [p.balance || 0, p.updatedAt || '', p.purpose || '', p.status || '', p.seenAt || ''].join('|');
    var t = today(), lines = chargeLines(p.bmhId, sig), todayFam = '', todayName = '';
    var byFam = {};
    lines.forEach(function (l) {
      if (!l || !l.desc || l.deleted || l.removed || l.cancelled || l.voided) return;
      var ld = dk(l.dept || ''); if (ld && ld !== dept) return;
      var fam = famOf(l.desc); if (!fam) return;
      var day = dayKey(l.ts || l.date || l.createdAt); if (!day) return;
      (byFam[fam] = byFam[fam] || {})[day] = String(l.desc);
      if (day === t && !todayFam) { todayFam = fam; todayName = String(l.desc); }
    });
    if (!todayFam) return dueFor(p, dept, byFam, t);
    var key = planKey(p.bmhId, dept, todayFam), pl = plan(key) || {}, d0 = defaults(dept, todayFam);
    var planned = Math.max(1, Math.min(30, Number(pl.planned) || d0.planned));
    var gap = Math.max(1, Math.min(365, Number(pl.gap) || d0.gap));
    var extra = Math.max(-20, Math.min(20, Number(pl.extra) || 0));
    // this course: going back from today, stop at a break longer than 4 gaps (at least 120 days)
    var days = Object.keys(byFam[todayFam]).filter(function (d) { return d <= t; }).sort();
    var limit = Math.max(120, gap * 4), course = [];
    for (var i = days.length - 1; i >= 0; i--) {
      if (course.length && daysBetween(days[i], course[0]) > limit) break;
      course.unshift(days[i]);
    }
    var done = Math.max(1, course.length + extra); // today's sitting counts
    var nextNo = done + 1, complete = done >= planned;
    var nextDay = complete ? '' : notSunday(addDays(t, gap));
    var booked = (pl.booked && pl.booked[nextNo]) || '';
    return { key: key, dept: dept, fam: todayFam, name: String(pl.name || '').trim() || todayName, chargeName: todayName,
      planned: planned, gap: gap, extra: extra, days: course, done: done, nextNo: nextNo, complete: complete, nextDay: nextDay, booked: booked, plan: pl };
  }

  // Patient back for the next sitting (not charged yet today): show the course they are on when today is near the
  // due date (from a week / a third of the gap before it) or near their booked sitting appointment, until 4 gaps
  // have passed. Nothing is booked from this; booking happens once the sitting is charged.
  function courseOf(days, gap, t) {
    var limit = Math.max(120, gap * 4), course = [];
    for (var i = days.length - 1; i >= 0; i--) { if (course.length && daysBetween(days[i], course[0]) > limit) break; course.unshift(days[i]); }
    return course;
  }
  function bookedApt(pl, no) {
    var id = pl && pl.booked && pl.booked[no]; if (!id) return null;
    try { return ((typeof APPOINTMENTS !== 'undefined' ? APPOINTMENTS : window.APPOINTMENTS) || []).find(function (a) { return a && (a._key === id || a.id === id); }) || null; } catch (e) { return null; }
  }
  function dueFor(p, dept, byFam, t) {
    var best = null;
    Object.keys(byFam).forEach(function (fam) {
      var days = Object.keys(byFam[fam]).filter(function (d) { return d < t; }).sort(); if (!days.length) return;
      var last = days[days.length - 1];
      if (!best || last > best.last) best = { fam: fam, days: days, last: last, name: byFam[fam][last] };
    });
    if (!best) return null;
    var key = planKey(p.bmhId, dept, best.fam), pl = plan(key) || {}, d0 = defaults(dept, best.fam);
    var planned = Math.max(1, Math.min(30, Number(pl.planned) || d0.planned));
    var gap = Math.max(1, Math.min(365, Number(pl.gap) || d0.gap));
    var extra = Math.max(-20, Math.min(20, Number(pl.extra) || 0));
    var course = courseOf(best.days, gap, t);
    if (daysBetween(best.last, t) > Math.max(120, gap * 4)) return null;
    var done = Math.max(1, course.length + extra);
    if (done >= planned) return null;
    var nextNo = done + 1, apt = bookedApt(pl, nextNo);
    var dueDay = (apt && (apt.date || apt.apptDate)) || notSunday(addDays(best.last, gap));
    var early = Math.max(7, Math.round(gap / 3));
    if (daysBetween(t, dueDay) > early) return null; // too early — not here for the sitting
    return { mode: 'due', key: key, dept: dept, fam: best.fam, name: String(pl.name || '').trim() || best.name, chargeName: best.name,
      planned: planned, gap: gap, extra: extra, days: course, done: done, nextNo: nextNo, complete: false, dueDay: dueDay,
      nextDay: notSunday(addDays(t, gap)), booked: (pl.booked && pl.booked[nextNo]) || '', aptBooked: !!apt, plan: pl };
  }

  // ── automatic booking of the next sitting (once per sitting, claimed with a transaction) ──
  var booking = {};
  function aptDeptOk(a, dept) { return dk(a.dept || '') === dept; }
  function maybeBook(p, s) {
    if (!s || s.mode === 'due' || s.complete || s.booked || booking[s.key + s.nextNo] || !db() || !me()) return;
    booking[s.key + s.nextNo] = 1;
    var aptId = 'A' + Date.now() + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
    var slot = db().ref('sittingPlans/' + s.key + '/booked/' + s.nextNo);
    // the patient already has an appointment in this department on that day: use it, never book a second one
    var dup = null;
    try { if (typeof window.bmhFindDuplicateAppointment === 'function') dup = window.bmhFindDuplicateAppointment({ bmhId: p.bmhId, date: s.nextDay, dept: s.dept, doctor: p.assignedDoctor || p.doctor || '' }); } catch (e) {}
    if (dup) { var dupId = String(dup._key || dup.id || ''); if (dupId) slot.transaction(function (cur) { return cur ? undefined : dupId; }, function () {}); return; }
    slot.transaction(function (cur) { return cur ? undefined : aptId; }, function (err, committed) {
      if (err || !committed) return;
      var doctor = p.assignedDoctor || p.doctor || (me() && me().name) || '';
      var centre = p.centre || (me() && me().centre) || 'CHD';
      var date = s.nextDay, time = '';
      try { time = getNextAvailableApptSlotFrom(date, doctor, preferredSlot(date), centre); } catch (e) {}
      var apt = { id: aptId, bmhId: p.bmhId, patient: p.name || '', mob: p.mob || p.mobile || '', date: date, time: time || '',
        dept: s.dept, doctor: doctor, centre: centre, purpose: s.name + ' · Sitting ' + s.nextNo + ' of ' + s.planned,
        status: 'booked', source: 'sittings', sittingKey: s.key, sittingNo: s.nextNo, appointmentMode: 'In person',
        bookedAt: new Date().toISOString(), bookedBy: (me() && (me().name || me().username)) || '' };
      db().ref('appointments/' + aptId).set(apt).then(function () {
        try { if (Array.isArray(APPOINTMENTS) && !APPOINTMENTS.some(function (a) { return a && a.id === aptId; })) APPOINTMENTS.push(Object.assign({ _key: aptId }, apt)); } catch (e) {}
      }).catch(function () { slot.set(null).catch(function () {}); });
    });
  }
  // gap / number changed: move the booked next sitting (if not seen yet), or cancel it if no more sittings are planned
  function moveBooked(s, newDay, cancel) {
    if (!db()) return;
    db().ref('sittingPlans/' + s.key + '/booked/' + s.nextNo).once('value').then(function (snap) { var id = snap.val(); if (id) moveBookedId(s, String(id), newDay, cancel); }).catch(function () {});
  }
  function moveBookedId(s, id, newDay, cancel) {
    var a = null; try { a = (typeof APPOINTMENTS !== 'undefined' ? APPOINTMENTS : (window.APPOINTMENTS || [])).find(function (x) { return x && (x.id === id || x._key === id); }); } catch (e) {}
    if (a && /done|seen|arrived|completed|cancel/i.test(String(a.status || ''))) return;
    if (cancel) {
      db().ref('appointments/' + id).update({ status: 'cancelled', cancelledReason: 'No more sittings planned', updatedAt: new Date().toISOString() }).catch(function () {});
      db().ref('sittingPlans/' + s.key + '/booked/' + s.nextNo).set(null).catch(function () {});
      return;
    }
    var patch = { date: newDay, updatedAt: new Date().toISOString(), updatedBy: (me() && me().name) || '', purpose: s.name + ' · Sitting ' + s.nextNo + ' of ' + s.planned };
    try { var doc = (a && a.doctor) || ''; var c = (a && a.centre) || 'CHD'; var tm = getNextAvailableApptSlotFrom(newDay, doc, preferredSlot(newDay), c, id); if (tm) patch.time = tm; } catch (e) {}
    db().ref('appointments/' + id).update(patch).catch(function () {});
  }

  // ── what goes beside the name ──
  function dotsHtml(done, planned) {
    var n = Math.min(planned, 10), lit = planned > 10 ? Math.round(Math.min(done, planned) / planned * 10) : Math.min(done, planned), h = '';
    for (var i = 0; i < n; i++) h += '<span style="display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:2px;vertical-align:-1px;background:' + (i < lit ? '#1a8c3c' : '#d8dee6') + '"></span>';
    return h;
  }
  var ROWS = {};
  function blockHtml(p, s) {
    var rk = s.key; ROWS[rk] = { p: p, s: s };
    var next = s.complete ? '<b style="color:#1a8c3c">all ' + s.planned + ' done ✅</b>' : 'next ' + esc(fmt(s.nextDay)) + ' 📅';
    if (s.mode === 'due') {
      var dd = daysBetween(s.dueDay, today());
      var when = dd === 0 ? 'due today' : dd > 0 ? 'due ' + esc(fmt(s.dueDay)) + ' (' + dd + 'd late)' : 'due ' + esc(fmt(s.dueDay));
      return '<div class="bmh-qsit" style="margin-left:10px;padding-left:12px;border-left:2px solid #f3d48a;min-width:0">'
        + '<div style="font-weight:800;font-size:15px;line-height:1.05;white-space:nowrap;color:#1a3c6e;max-width:330px;overflow:hidden;text-overflow:ellipsis" title="' + esc(s.name) + '">' + esc(s.name) + '</div>'
        + '<div style="font-size:11px;color:var(--g1);white-space:nowrap;margin-top:1px">' + dotsHtml(s.done, s.planned) + ' <b style="color:#b45309">Sitting ' + s.nextNo + ' of ' + s.planned + ' ' + when + '</b>' + (s.aptBooked ? ' 📅' : '') + '</div>'
        + '<div style="margin-top:2px;font-size:11px;white-space:nowrap"><a href="javascript:void(0)" onclick="event.stopPropagation();bmhQueueSittingsEdit(\'' + esc(rk) + '\')" style="font-weight:800;color:var(--bmh-blue)">✏️ Name / sittings / gap</a></div></div>';
    }
    return '<div class="bmh-qsit" style="margin-left:10px;padding-left:12px;border-left:2px solid #cfe6d6;min-width:0">'
      + '<div style="font-weight:800;font-size:15px;line-height:1.05;white-space:nowrap;color:#1a3c6e;max-width:330px;overflow:hidden;text-overflow:ellipsis" title="' + esc(s.name) + '">' + esc(s.name) + '</div>'
      + '<div style="font-size:11px;color:var(--g1);white-space:nowrap;margin-top:1px">' + dotsHtml(s.done, s.planned) + ' <b style="color:#1a8c3c">' + Math.min(s.done, s.planned) + ' of ' + s.planned + ' today</b> · ' + next + '</div>'
      + '<div style="margin-top:2px;font-size:11px;white-space:nowrap"><a href="javascript:void(0)" onclick="event.stopPropagation();bmhQueueSittingsEdit(\'' + esc(rk) + '\')" style="font-weight:800;color:var(--bmh-blue)">✏️ Name / sittings / gap</a></div></div>';
  }
  function inject(html, p) {
    var s = null; try { s = sittingsFor(p); } catch (e) { s = null; }
    if (!s) return html;
    try { maybeBook(p, s); } catch (e) {}
    var nameStart = html.indexOf('<div><div style="font-weight:800;font-size:15px');
    if (nameStart < 0) return html;
    var marker = '</div></div></td>', at = html.indexOf(marker, nameStart);
    if (at < 0) return html;
    html = html.slice(0, at) + '</div>' + blockHtml(p, s) + '</div></td>' + html.slice(at + marker.length);
    return html.replace('<div><div style="font-weight:800;font-size:15px', '<div style="width:205px;flex:0 0 205px;min-width:0"><div style="font-weight:800;font-size:15px');
  }

  var redrawT = 0;
  function redraw() {
    clearTimeout(redrawT);
    redrawT = setTimeout(function () {
      try { window._bmhLastDocQueueSignature = ''; if (typeof renderDocQueue === 'function') renderDocQueue(); } catch (e) {}
    }, 400);
  }

  // ── the edit box ──
  function chargeNames(dept, fam) {
    var rows = []; try { rows = (window.CHARGES_DATA && window.CHARGES_DATA.length ? window.CHARGES_DATA : (typeof CHARGES_DATA !== 'undefined' ? CHARGES_DATA : [])) || []; } catch (e) {}
    var cat = CHARGE_CATS[dept], seen = {}, out = [];
    rows.forEach(function (r) {
      if (!r || !r.name) return;
      var c = String(r.cat || r.dept || '');
      if (cat && c && !cat.test(c) && dk(c) !== dept) return;
      var n = String(r.name).trim(), k = n.toLowerCase(); if (seen[k]) return; seen[k] = 1;
      out.push({ n: n, price: Number(r.chd || r.price || r.amount || 0), same: famOf(n) === fam ? 1 : 0, sit: famOf(n) ? 1 : 0 });
    });
    return out.sort(function (a, b) { return b.same - a.same || b.sit - a.sit || a.n.localeCompare(b.n); });
  }
  function closeBox() { var o = document.getElementById('bmh-qsit-ov'); if (o) o.remove(); }
  function nextText(s, planned, gap, extra) {
    var done = Math.max(1, s.days.length + extra);
    if (s.mode === 'due') {
      if (done >= planned) return 'All ' + planned + ' sittings are done — nothing more will be booked.';
      return 'Sitting ' + (done + 1) + ' of ' + planned + ' is due ' + esc(fmtLong(s.dueDay)) + '. Once it is charged today, sitting ' + (done + 2 <= planned ? (done + 2) + ' is booked for <b>' + esc(fmtLong(notSunday(addDays(today(), gap)))) + '</b>' : 'this is the last one — nothing more is booked') + '.';
    }
    if (done >= planned) return 'This is the last planned sitting (' + Math.min(done, planned) + ' of ' + planned + ') — no further appointment is booked.';
    var day = notSunday(addDays(today(), gap)), doc = (s.row && (s.row.assignedDoctor || s.row.doctor)) || '';
    return 'Sitting ' + (done + 1) + ' of ' + planned + ' → <b>' + esc(fmtLong(day)) + '</b>' + (doc ? ' with ' + esc(doc) : '') + ' (moves to Monday if it falls on a Sunday)';
  }
  function edit(key) {
    var r = ROWS[key]; if (!r) return;
    var s = r.s, p = r.p; s.row = p;
    closeBox();
    var names = chargeNames(s.dept, s.fam);
    var ov = document.createElement('div');
    ov.id = 'bmh-qsit-ov';
    ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.35);display:flex;align-items:flex-start;justify-content:center;padding-top:8vh';
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeBox(); });
    var lab = 'display:block;font-size:10.5px;font-weight:800;color:#444;margin:10px 0 4px;text-transform:uppercase;letter-spacing:.3px';
    var inp = 'width:100%;box-sizing:border-box;padding:7px 9px;border:1.5px solid #cbd5e1;border-radius:7px;font-size:13px';
    ov.innerHTML = '<div style="background:#fff;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:16px 18px;width:min(480px,94vw);max-height:84vh;overflow:auto" onclick="event.stopPropagation()">'
      + '<div style="font-size:15px;font-weight:900;color:#1A3C6E">✏️ Sittings — ' + esc(p.name || '') + ' <span style="font-family:var(--mono);font-size:11px;color:var(--bmh-teal)">' + esc(p.bmhId) + '</span></div>'
      + '<div style="font-size:11.5px;color:#555;margin:2px 0 4px">' + esc(DEPT_LABEL[s.dept] || s.dept) + (s.mode === 'due' ? ' · last sitting ' + esc(fmt(s.days[s.days.length - 1] || '')) + ' (' + esc(s.chargeName) + ')' : ' · charged today: ' + esc(s.chargeName)) + '</div>'
      + '<label style="' + lab + '">Procedure / sitting name (from ' + esc(DEPT_LABEL[s.dept] || '') + ' charges)</label>'
      + '<input id="bmh-qsit-name" style="' + inp + '" autocomplete="off" value="' + esc(s.name) + '">'
      + '<div id="bmh-qsit-dd" style="border:1.5px solid #1a56db;border-radius:7px;margin-top:2px;font-size:12px;max-height:170px;overflow:auto;display:none"></div>'
      + '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">'
      + '<div><label style="' + lab + '">Planned sittings</label><input id="bmh-qsit-pl" type="number" min="1" max="30" value="' + s.planned + '" style="' + inp + '"></div>'
      + '<div><label style="' + lab + '">Gap (days)</label><input id="bmh-qsit-gap" type="number" min="1" max="365" value="' + s.gap + '" style="' + inp + '"></div>'
      + '<div><label style="' + lab + '" title="Sittings done but not charged here (or minus to remove a wrong one)">Add by hand</label><input id="bmh-qsit-ex" type="number" min="-20" max="20" value="' + s.extra + '" style="' + inp + '"></div></div>'
      + '<div style="font-size:11px;color:#555;margin-top:6px">Sittings so far: ' + esc(s.days.map(function (d, i) { return (i + 1) + ') ' + fmt(d); }).join(' · ') || '—') + (s.extra ? ' · ' + (s.extra > 0 ? '+' : '') + s.extra + ' by hand' : '') + '</div>'
      + '<div style="margin-top:12px;font-size:12.5px;background:#f3faf5;border:1px solid #cfe6d6;border-radius:8px;padding:8px 10px;line-height:1.45">'
      + '<div style="font-weight:900;color:#1a6b34">🔁 The next sitting is booked automatically</div>'
      + 'After each sitting, the next one is put in <b>' + esc(DEPT_LABEL[s.dept] || '') + ' appointments</b> using the gap set here, with the same doctor — no need to book it.'
      + '<div id="bmh-qsit-next" style="margin-top:5px">' + nextText(s, s.planned, s.gap, s.extra) + '</div></div>'
      + '<div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn btn-gray btn-sm" id="bmh-qsit-cancel">Cancel</button><button type="button" class="btn btn-gold btn-sm" id="bmh-qsit-save">Save</button></div></div>';
    document.body.appendChild(ov);
    var nameEl = document.getElementById('bmh-qsit-name'), dd = document.getElementById('bmh-qsit-dd');
    function list(q) {
      q = String(q || '').toLowerCase().trim();
      var words = q.split(/\s+/).filter(Boolean);
      var hits = names.filter(function (x) { var n = x.n.toLowerCase(); return !words.length || words.every(function (w) { return n.indexOf(w) >= 0; }); }).slice(0, 30);
      if (!hits.length) { dd.style.display = 'none'; return; }
      dd.innerHTML = hits.map(function (x, i) { return '<div data-n="' + esc(x.n) + '" style="padding:6px 9px;border-bottom:1px solid #eee;cursor:pointer;' + (x.same ? 'font-weight:800;' : '') + '">' + esc(x.n) + (x.price ? ' · ₹' + x.price.toLocaleString('en-IN') : '') + '</div>'; }).join('');
      dd.style.display = 'block';
      [].forEach.call(dd.querySelectorAll('[data-n]'), function (el) {
        el.addEventListener('mousedown', function (e) { e.preventDefault(); nameEl.value = el.getAttribute('data-n'); dd.style.display = 'none'; });
        el.addEventListener('mouseenter', function () { el.style.background = '#e8f0fe'; }); el.addEventListener('mouseleave', function () { el.style.background = ''; });
      });
    }
    nameEl.addEventListener('focus', function () { list(''); });
    nameEl.addEventListener('input', function () { list(nameEl.value); });
    nameEl.addEventListener('blur', function () { setTimeout(function () { dd.style.display = 'none'; }, 150); });
    function num(id, d, lo, hi) { var n = Math.round(Number(document.getElementById(id).value)); return isFinite(n) && document.getElementById(id).value !== '' ? Math.max(lo, Math.min(hi, n)) : d; }
    function upd() { document.getElementById('bmh-qsit-next').innerHTML = nextText(s, num('bmh-qsit-pl', s.planned, 1, 30), num('bmh-qsit-gap', s.gap, 1, 365), num('bmh-qsit-ex', s.extra, -20, 20)); }
    ['bmh-qsit-pl', 'bmh-qsit-gap', 'bmh-qsit-ex'].forEach(function (id) { document.getElementById(id).addEventListener('input', upd); });
    document.getElementById('bmh-qsit-cancel').onclick = closeBox;
    document.getElementById('bmh-qsit-save').onclick = function () {
      if (!db()) { try { showToast('Not connected — please try again', 'e'); } catch (e) {} return; }
      var planned = num('bmh-qsit-pl', s.planned, 1, 30), gap = num('bmh-qsit-gap', s.gap, 1, 365), extra = num('bmh-qsit-ex', s.extra, -20, 20);
      var name = String(nameEl.value || '').replace(/\s+/g, ' ').trim() || s.chargeName;
      var patch = { name: name, planned: planned, gap: gap, extra: extra, bmhId: p.bmhId, dept: s.dept, fam: s.fam,
        updatedAt: new Date().toISOString(), updatedBy: (me() && (me().name || me().username)) || '' };
      db().ref('sittingPlans/' + s.key).update(patch).then(function () {
        plans[s.key] = Object.assign({}, plans[s.key] || {}, patch);
        // a sitting already booked for the next number: move it to the new date (or cancel if no more are planned)
        var done = Math.max(1, s.days.length + extra);
        if (s.mode !== 'due' && done + 1 === s.nextNo) {
          if (done >= planned) moveBooked(s, '', true);
          else if (gap !== s.gap || name !== s.name || planned !== s.planned) moveBooked(Object.assign({}, s, { name: name, planned: planned }), notSunday(addDays(today(), gap)));
        }
        try { showToast('Sittings saved ✓', 's'); } catch (e) {}
        closeBox(); redraw();
      }).catch(function () { try { showToast('Could not save — please try again', 'e'); } catch (e) {} });
    };
  }
  window.bmhQueueSittingsEdit = edit;
  window.bmhQueueSittingsFor = sittingsFor;

  // ── hook into the queue row ──
  var tries = 0;
  (function hook() {
    var f = window.buildQTableRow;
    if (typeof f === 'function' && !f.__bmhSit) {
      var w = function (p) { var h = f.apply(this, arguments); try { if (p && !p._preReg && typeof h === 'string') h = inject(h, p); } catch (e) {} return h; };
      w.__bmhSit = true; window.buildQTableRow = w;
      redraw();
      return;
    }
    if (++tries < 40) setTimeout(hook, 1000);
  })();
})();
