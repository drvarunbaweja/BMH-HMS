/* anc-schedule.js — ANC scans & vaccines calendar.
 * 1. OBG prescription: "📅 ANC calendar page" tick adds one A4 page with the patient's
 *    USG and vaccination dates (worked out from EDD by USG, else LMP, else EDD).
 * 2. Reports → "ANC Calls": each ANC mother whose next scan / injection starts within a
 *    week (or is running now). Uses the Advised Procedures call sheet and log
 *    (procedureFollowups/<bmhId>__obg__anc-<item>, kind 'anc').
 */
(function () {
  'use strict';

  var DAY = 86400000;
  // s / e = first and last day of the window, counted in days from the LMP.
  var ITEMS = [
    { id: 'dating', group: 'usg', title: 'Dating Scan', when: '6 – 8 weeks', s: 42, e: 62, call: 'Dating scan reminder',
      why: 'Confirms the pregnancy is inside the womb, checks the baby\'s heartbeat and how many babies there are, and fixes your exact due date.' },
    { id: 'nt', group: 'usg', title: 'NT / NB Scan + Dual Test (blood test)', when: '11 – 13 weeks', s: 77, e: 97, call: 'NT/NB scan + Dual test reminder',
      why: 'Measures the fluid behind the baby\'s neck and the nose bone, with a blood test, to check the chance of Down syndrome. It can only be done in these weeks — please do not miss it.' },
    { id: 'l2', group: 'usg', title: 'Level II Scan (Anomaly Scan)', when: '18 – 19 weeks', s: 126, e: 139, call: 'Level II USG reminder',
      why: 'A detailed scan of the baby\'s brain, heart, spine, kidneys, hands, feet and face, and of where the placenta lies.' },
    { id: 'growth', group: 'usg', title: 'Growth Scan', when: '28 weeks', s: 196, e: 202, call: 'Growth scan reminder',
      why: 'Checks that the baby is growing well, the water around the baby, and the blood flow from you to the baby.' },
    { id: 'final', group: 'usg', title: 'Final USG Scan', when: '35 – 36 weeks', s: 245, e: 258, call: 'Final USG reminder',
      why: 'Checks the baby\'s position (head down or not), weight and water before delivery, so we can plan a safe delivery.' },
    { id: 'tet1', group: 'vac', title: 'Injection Tetvac — Dose 1', when: '12 weeks', s: 84, e: 90, call: 'Inj Tetvac dose 1 reminder',
      why: 'Protects you and your newborn baby from tetanus (lockjaw), a serious infection.' },
    { id: 'tet2', group: 'vac', title: 'Injection Tetvac — Dose 2', when: '16 weeks', s: 112, e: 118, call: 'Inj Tetvac dose 2 reminder',
      why: 'The second dose completes the tetanus protection. One dose alone is not enough.' },
    { id: 'flu', group: 'vac', title: 'Injection Flu Vaccine', when: '24 weeks', s: 168, e: 174, call: 'Inj Flu vaccine reminder',
      why: 'Flu can be more serious in pregnancy. This protects you, and passes protection to the baby for the first months after birth.' },
    { id: 'tdap', group: 'vac', title: 'Injection T-dap', when: '28 weeks', s: 196, e: 202, call: 'Inj T-dap reminder',
      why: 'Your antibodies pass to the baby and protect the newborn from whooping cough, tetanus and diphtheria until the baby\'s own vaccines start.' }
  ];
  var VACCINE_GRACE = 14; // injections can still be given a little late; scans cannot

  // ── Dates ────────────────────────────────────────────────────────────────
  function isoOf(v) {
    var s = String(v == null ? '' : v).trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return '';
  }
  function t(iso) { return Date.parse(iso + 'T12:00:00'); }
  function addDays(iso, n) { var d = new Date(t(iso) + n * DAY); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmt(iso) { if (!iso) return '—'; var p = iso.split('-'); return p[2] + ' ' + MON[+p[1] - 1] + ' ' + p[0]; }
  function fmtShort(iso) { if (!iso) return '—'; var p = iso.split('-'); return p[2] + ' ' + MON[+p[1] - 1]; }
  function gaText(days) { return days < 0 ? '—' : Math.floor(days / 7) + ' weeks ' + (days % 7) + ' day' + (days % 7 === 1 ? '' : 's'); }

  // Dates are counted from the EDD by USG when there is one, else from the LMP, else the EDD by dates.
  function basisFrom(src) {
    var lmp = isoOf(src.lmp), usg = isoOf(src.eddUsg), eddDate = isoOf(src.eddDate);
    if (usg) return { start: addDays(usg, -280), lmp: lmp, edd: usg, source: 'usg' };
    if (lmp) return { start: lmp, lmp: lmp, edd: eddDate || addDays(lmp, 280), source: 'lmp' };
    if (eddDate) return { start: addDays(eddDate, -280), lmp: '', edd: eddDate, source: 'edd' };
    return null;
  }
  function schedule(basis, today) {
    today = today || todayIso();
    var ga = Math.round((t(today) - t(basis.start)) / DAY);
    return ITEMS.map(function (it) {
      var from = addDays(basis.start, it.s), to = addDays(basis.start, it.e);
      var lastOk = it.group === 'vac' ? addDays(to, VACCINE_GRACE) : to;
      var state = today > lastOk ? 'past' : today > to ? 'late' : today >= from ? 'now' : 'upcoming';
      return Object.assign({}, it, { from: from, to: to, lastOk: lastOk, callOn: addDays(from, -7), state: state, gaToday: ga });
    });
  }
  function rangeText(it) { return it.from === it.to ? fmt(it.from) : (fmtShort(it.from) + ' – ' + fmt(it.to)); }

  // ── Small helpers ────────────────────────────────────────────────────────
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function assetUrl(name) {
    try { return new URL('assets/' + name, document.querySelector('base') ? document.querySelector('base').href : window.location.href).href; } catch (e) { return 'assets/' + name; }
  }
  function hospitalDetail(label, fallback) {
    try { if (typeof getHospitalDetailValue === 'function') return getHospitalDetailValue(label, fallback); } catch (e) {}
    return fallback;
  }
  function centreOf(v) { var c = String(v || '').toUpperCase(); return /RPR|ROPAR|RUP/.test(c) ? 'RPR' : (c ? 'CHD' : ''); }

  // ── A4 page ──────────────────────────────────────────────────────────────
  var CSS = ''
    + '@page bmhanc{size:A4 portrait;margin:0}'
    + '.anc-pg{page:bmhanc;break-before:page;page-break-before:always;width:210mm;height:296mm;overflow:hidden;box-sizing:border-box;padding:8mm 11mm 7mm;background:#fff;font-family:"Segoe UI",Arial,sans-serif;color:#1d2433;position:relative;display:flex;flex-direction:column}'
    + '.anc-pg>*{flex-shrink:0}.anc-pg *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '.anc-hd{display:flex;align-items:center;justify-content:space-between;gap:10mm;padding-bottom:3mm;border-bottom:1.2mm solid #1f3f99;position:relative}'
    + '.anc-hd:after{content:"";position:absolute;left:0;right:0;bottom:-2.2mm;height:.6mm;background:#e3262d}'
    + '.anc-hd img{height:16mm;width:auto}'
    + '.anc-hd .r{text-align:right;font-size:8.6pt;color:#46506a;line-height:1.35}'
    + '.anc-hd .r b{display:block;color:#1f3f99;font-size:11pt;letter-spacing:.2px}'
    + '.anc-title{margin:5mm 0 2.5mm;display:flex;align-items:flex-end;justify-content:space-between}'
    + '.anc-title h1{margin:0;font-size:19pt;color:#1f3f99;font-weight:800;letter-spacing:-.2px}'
    + '.anc-title h1 span{color:#e3262d}'
    + '.anc-title .sub{font-size:9.5pt;color:#5a6378;margin-top:1mm}'
    + '.anc-title .stamp{font-size:8pt;color:#5a6378;text-align:right}'
    + '.anc-pt{display:grid;grid-template-columns:repeat(4,1fr);gap:0;border:.35mm solid #c9d3ea;border-radius:3mm;overflow:hidden;background:#f5f8ff}'
    + '.anc-pt div{padding:1.6mm 3mm;border-right:.3mm solid #dbe2f2;border-bottom:.3mm solid #dbe2f2;font-size:10pt;font-weight:700;color:#1d2433}'
    + '.anc-pt div:nth-child(4n){border-right:none}.anc-pt div:nth-last-child(-n+4){border-bottom:none}'
    + '.anc-pt small{display:block;font-size:7pt;font-weight:700;color:#7a849b;text-transform:uppercase;letter-spacing:.5px;margin-bottom:.4mm}'
    + '.anc-pt .hl{background:#fff4f4;color:#c81e25}'
    + '.anc-tl{margin:4mm 1mm 0;position:relative;height:13mm}'
    + '.anc-tl .bar{position:absolute;left:0;right:0;top:6mm;height:2.2mm;border-radius:2mm;background:linear-gradient(90deg,#dfe7fb 0 33.3%,#cbd8f6 33.3% 66.6%,#b8c9f1 66.6%)}'
    + '.anc-tl .done{position:absolute;left:0;top:6mm;height:2.2mm;border-radius:2mm;background:#1f3f99}'
    + '.anc-tl .tri{position:absolute;top:9.5mm;font-size:6.8pt;color:#7a849b;font-weight:700;transform:translateX(-50%)}'
    + '.anc-tl .mk{position:absolute;top:5.2mm;width:3.8mm;height:3.8mm;margin-left:-1.9mm;border-radius:50%;border:.7mm solid #fff;box-shadow:0 0 0 .3mm #9fb0d8}'
    + '.anc-tl .mk.usg{background:#1f3f99}.anc-tl .mk.vac{background:#e3262d}'
    + '.anc-tl .you{position:absolute;top:0;transform:translateX(-50%);font-size:7pt;font-weight:800;color:#fff;background:#e3262d;border-radius:1.5mm;padding:.3mm 1.6mm;white-space:nowrap}'
    + '.anc-tl .you:after{content:"";position:absolute;left:50%;bottom:-1.2mm;margin-left:-1.2mm;border:1.2mm solid transparent;border-top-color:#e3262d;border-bottom:0}'
    + '.anc-tl .wk{position:absolute;top:9.5mm;font-size:6.8pt;color:#9aa3b8;transform:translateX(-50%);white-space:nowrap}'
    + '.anc-sec{margin-top:2.5mm}'
    + '.anc-sec h2{margin:0 0 1.5mm;font-size:11pt;display:flex;align-items:center;gap:2mm;color:#1f3f99}'
    + '.anc-sec.vac h2{color:#c81e25}'
    + '.anc-sec h2 i{font-style:normal;display:inline-flex;align-items:center;justify-content:center;width:5.6mm;height:5.6mm;border-radius:50%;background:#1f3f99;color:#fff;font-size:9pt}'
    + '.anc-sec.vac h2 i{background:#e3262d}'
    + '.anc-it{display:grid;grid-template-columns:17mm 1fr 27mm;gap:3mm;align-items:center;padding:1.3mm 2.5mm;border:.3mm solid #e1e6f2;border-left:1.4mm solid #1f3f99;border-radius:2mm;margin-bottom:1.3mm;background:#fff}'
    + '.anc-sec.vac .anc-it{border-left-color:#e3262d}'
    + '.anc-it .wk{font-size:8pt;font-weight:800;color:#1f3f99;background:#edf2ff;border-radius:1.6mm;text-align:center;padding:1.2mm .5mm;line-height:1.15}'
    + '.anc-sec.vac .anc-it .wk{color:#c81e25;background:#fff0f0}'
    + '.anc-it .nm{display:flex;align-items:baseline;justify-content:space-between;gap:3mm;font-size:10pt;font-weight:800;color:#1d2433}'
    + '.anc-it .dt{font-size:9.6pt;font-weight:800;color:#c81e25;white-space:nowrap}'
    + '.anc-sec.vac .anc-it .dt{color:#1f3f99}'
    + '.anc-it .why{font-size:7.9pt;color:#59627a;line-height:1.28;margin-top:.3mm}'
    + '.anc-it .box{font-size:7.4pt;color:#7a849b;text-align:center;border:.3mm dashed #b9c3da;border-radius:1.6mm;padding:1mm .8mm;line-height:1.45}'
    + '.anc-it .box b{display:block;color:#1d2433;font-size:7.8pt}'
    + '.anc-it.past{opacity:.55}.anc-it.past .dt{color:#7a849b}'
    + '.anc-it.now{background:#fffaf0;border-color:#f2d9a6}'
    + '.anc-tag{display:inline-block;white-space:nowrap;font-size:6.6pt;font-weight:800;border-radius:1.2mm;padding:.2mm 1.4mm;margin-left:1.5mm;vertical-align:middle}'
    + '.anc-tag.now{background:#e3262d;color:#fff}.anc-tag.past{background:#e6e9f0;color:#59627a}'
    + '.anc-ft{margin-top:auto;padding-top:2.5mm}'
    + '.anc-warn{border-radius:2.4mm;background:#fff1f1;border:.3mm solid #f4c4c6;padding:2.2mm 3mm;font-size:8.5pt;color:#7d1a1e;line-height:1.4}'
    + '.anc-warn b{color:#c81e25}'
    + '.anc-note{display:flex;justify-content:space-between;gap:6mm;margin-top:2.4mm;font-size:7.8pt;color:#5a6378;line-height:1.4}'
    + '.anc-note .call{color:#1f3f99;font-weight:800}'
    + '.anc-strip{margin-top:2.2mm;height:1.4mm;border-radius:1mm;background:linear-gradient(90deg,#1f3f99 0 70%,#e3262d 70%)}';

  function pageHtml(d) {
    var basis = d.basis;
    var today = d.today || todayIso();
    var items = schedule(basis, today);
    var ga = items[0].gaToday;
    var gaClamped = Math.max(0, Math.min(280, ga));
    var pct = function (days) { return (Math.max(0, Math.min(280, days)) / 280 * 100).toFixed(2) + '%'; };
    var centre = centreOf(d.centre) || 'CHD';
    var address = centre === 'RPR'
      ? hospitalDetail('Ropar Address', '1571/39, Opp. Civil Hospital, Preet Colony, Rupnagar, Punjab 140001')
      : hospitalDetail('Chandigarh Address', 'SCO #100, Near Delhi Public School, Sector 40C, Chandigarh 160036');
    var phone = hospitalDetail('Phone', '+91-81466 22802');
    var sourceText = basis.source === 'usg' ? 'Dates worked out from your EDD by ultrasound' : basis.source === 'lmp' ? 'Dates worked out from your LMP' : 'Dates worked out from your EDD';
    var row = function (it) {
      var tag = it.state === 'now' ? '<span class="anc-tag now">Due now</span>' : (it.state === 'past' || it.state === 'late') ? '<span class="anc-tag past">Date passed — tell your doctor if not done</span>' : '';
      return '<div class="anc-it ' + (it.state === 'now' ? 'now' : (it.state === 'past' || it.state === 'late') ? 'past' : '') + '">'
        + '<div class="wk">' + esc(it.when).replace(' – ', '–<br>') + '</div>'
        + '<div><div class="nm"><span>' + esc(it.title) + tag + '</span><span class="dt">' + esc(rangeText(it)) + '</span></div><div class="why">' + esc(it.why) + '</div></div>'
        + '<div class="box"><b>Done on</b>____ / ____ / ______</div></div>';
    };
    var marks = items.map(function (it) {
      return '<div class="mk ' + it.group + '" style="left:' + pct((it.s + it.e) / 2) + '"></div>';
    }).join('');
    var weekTicks = [0, 12, 20, 28, 36, 40].map(function (w) { return '<div class="wk" style="left:' + pct(w * 7) + '">' + w + ' wk</div>'; }).join('');
    var youLabel = ga < 0 ? '' : ga > 280 ? 'Due date passed' : 'You are here · ' + Math.floor(ga / 7) + 'w ' + (ga % 7) + 'd';
    return '<div class="anc-pg">'
      + '<div class="anc-hd"><img src="' + esc(assetUrl('baweja-1.png')) + '" alt="Baweja Multi Speciality Hospital">'
      + '<div class="r"><b>Department of Obstetrics &amp; Gynaecology</b>' + esc(d.doctor || '') + '<br>' + esc(address) + '<br>📞 ' + esc(phone) + '</div></div>'
      + '<div class="anc-title"><div><h1>My Pregnancy <span>Calendar</span></h1><div class="sub">Your ultrasound scans and injections — with the dates planned for you</div></div>'
      + '<div class="stamp">Prepared on ' + esc(fmt(today)) + '<br>' + esc(sourceText) + '</div></div>'
      + '<div class="anc-pt">'
      + '<div><small>Patient</small>' + esc(d.name || '—') + '</div>'
      + '<div><small>BMSH ID</small>' + esc(d.id || '—') + '</div>'
      + '<div><small>Age</small>' + esc(d.age || '—') + '</div>'
      + '<div><small>Phone</small>' + esc(d.phone || '—') + '</div>'
      + '<div><small>LMP</small>' + esc(basis.lmp ? fmt(basis.lmp) : '—') + '</div>'
      + '<div class="hl"><small>Expected delivery (EDD)</small>' + esc(fmt(basis.edd)) + '</div>'
      + '<div><small>Pregnancy today</small>' + esc(gaText(ga)) + '</div>'
      + '<div><small>Obstetric score</small>' + esc(d.gpal || '—') + '</div>'
      + '</div>'
      + '<div class="anc-tl"><div class="bar"></div><div class="done" style="width:' + pct(gaClamped) + '"></div>' + marks + weekTicks
      + (youLabel ? '<div class="you" style="left:' + pct(gaClamped) + '">' + esc(youLabel) + '</div>' : '') + '</div>'
      + '<div class="anc-sec usg"><h2><i>1</i>Ultrasound (USG) scans</h2>' + items.filter(function (i) { return i.group === 'usg'; }).map(row).join('') + '</div>'
      + '<div class="anc-sec vac"><h2><i>2</i>Vaccinations (injections)</h2>' + items.filter(function (i) { return i.group === 'vac'; }).map(row).join('') + '</div>'
      + '<div class="anc-ft"><div class="anc-warn"><b>Come to the hospital at once if you have:</b> bleeding or leaking of water · baby moving less · severe headache or blurred vision · swelling of face or hands · fits · severe pain in the tummy.</div>'
      + '<div class="anc-note"><div><span class="call">Our team will call you about one week before each date.</span> Please bring this sheet to every visit and ask us to tick each scan and injection when it is done.</div>'
      + '<div style="text-align:right;white-space:nowrap">Dates are a guide.<br>Your doctor may change them.</div></div><div class="anc-strip"></div></div>'
      + '</div>';
  }
  function printPartHtml(d) { return '<style>' + CSS + '</style>' + pageHtml(d); }

  // ── Prescription print hook ──────────────────────────────────────────────
  function val(id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; }
  function currentPageData() {
    var p = window.CURRENT_PATIENT || {};
    var lv = (p.lastVisitByDept && p.lastVisitByDept.obg) || p.lastVisit || {};
    var basis = basisFrom({
      lmp: val('obg-lmp') || val('obg-obs-lmp') || lv.lmp || lv['obg-obs-lmp'],
      eddUsg: val('obg-obs-edd-usg') || lv['obg-obs-edd-usg'],
      eddDate: val('obg-obs-edd-date') || lv['obg-obs-edd-date'] || lv.edd
    });
    if (!basis) return null;
    var g = val('obg-g') || lv.g, pa = val('obg-p') || lv.p, a = val('obg-a') || lv.a, l = val('obg-l') || lv.l;
    var gpal = lv.gravida || ((g || pa || a || l) ? 'G' + (g || 0) + 'P' + (pa || 0) + 'A' + (a || 0) + 'L' + (l || 0) : '');
    var doc = '';
    try { doc = (typeof CURRENT_USER !== 'undefined' && CURRENT_USER && /dr\.?\s/i.test(CURRENT_USER.name || '')) ? CURRENT_USER.name : (lv.doctor || p.assignedDoctor || ''); } catch (e) {}
    var id = p.bmhId || '';
    try { if (typeof formatBmhIdForDisplay === 'function') id = formatBmhIdForDisplay(id); } catch (e) {}
    var age = String(p.age || '').trim();
    if (/^\d+$/.test(age)) age += ' years';
    var centre = p.centre || lv.centre || '';
    try { if (!centre && typeof CURRENT_USER !== 'undefined' && CURRENT_USER) centre = CURRENT_USER.centre || ''; } catch (e) {}
    return { basis: basis, name: p.name, id: id, age: age, phone: p.mob || p.mobile || p.phone || '', gpal: gpal, doctor: doc, centre: centre };
  }
  var origRx = window.printUnifiedRx;
  if (typeof origRx === 'function') {
    window.printUnifiedRx = function (deptId) {
      var want = deptId === 'obg' && !!(document.getElementById('obg-inc-anc-cal') || {}).checked;
      window.__bmhAncCalPrint = want;
      try { return origRx.apply(this, arguments); } finally { window.__bmhAncCalPrint = false; }
    };
  }
  var origSafe = window.safePrint;
  if (typeof origSafe === 'function') {
    window.safePrint = function (html) {
      if (window.__bmhAncCalPrint && typeof html === 'string') {
        window.__bmhAncCalPrint = false;
        try {
          var d = currentPageData();
          if (!d) {
            if (typeof showToast === 'function') showToast('ANC calendar not added — enter the LMP or EDD first', 'w');
          } else {
            var extra = printPartHtml(d);
            var i = html.lastIndexOf('</body>');
            html = i >= 0 ? html.slice(0, i) + extra + html.slice(i) : html + extra;
          }
        } catch (e) { console.warn('[anc-schedule] print', e); }
      }
      return origSafe.apply(this, [html].concat([].slice.call(arguments, 1)));
    };
  }

  // ── ANC Calls list (Reports → Report View → ANC Calls) ───────────────────
  window._bmhAncFilter = window._bmhAncFilter || 'now';
  function api() { return window.bmhAdvisedFollowupApi || null; }
  function centreName(c) { return ({ RPR: 'Ropar', CHD: 'Chandigarh' })[centreOf(c) || 'CHD']; }
  function callRows() {
    var a = api();
    if (typeof getExpectedDeliveryRows !== 'function') return [];
    var today = todayIso();
    var horizon = addDays(today, 30);
    var out = [];
    getExpectedDeliveryRows({ allDates: true }).forEach(function (m) {
      if (!m.eddIso || m.state === 'delivered' || m.state === 'booked') return;
      var basis = { start: addDays(m.eddIso, -280), lmp: isoOf(m.lmp), edd: m.eddIso };
      // Items starting the same day (Growth scan + T-dap at 28 weeks) are one call.
      var merged = [];
      schedule(basis, today).forEach(function (it) {
        var same = merged.find(function (x) { return x.from === it.from && x.to === it.to; });
        if (!same) { merged.push(Object.assign({}, it, { parts: [it] })); return; }
        same.parts.push(it);
        same.id += '-' + it.id;
        same.call = same.call.replace(/ reminder$/, '') + ' + ' + it.call;
        same.title += ' + ' + it.title;
        same.group = same.group === it.group ? it.group : 'mix';
        if (it.state === 'late' || it.lastOk > same.lastOk) { same.state = it.state; same.lastOk = it.lastOk; }
      });
      merged.forEach(function (it) {
        if (it.state === 'past') return;
        var bucket = today >= it.callOn ? 'now' : (it.callOn <= horizon ? 'upcoming' : '');
        if (!bucket) return;
        var key = a ? a.key(m.bmhId, 'obg', 'anc-' + it.id) : (m.bmhId + '__obg__anc-' + it.id);
        var rec = a ? a.record(key) : null;
        var samePregnancy = !rec || !rec.eddIso || Math.abs(t(rec.eddIso) - t(m.eddIso)) <= 120 * DAY;
        if (!samePregnancy) rec = null;
        var closed = !!(rec && !rec.dropped && rec.status === 'closed');
        var statusText = it.state === 'late' ? 'Late — give as soon as possible (window ended ' + fmtShort(it.to) + ')'
          : it.state === 'now' ? 'Due now · until ' + fmtShort(it.to)
          : 'Due from ' + fmtShort(it.from) + (it.from !== it.to ? ' to ' + fmtShort(it.to) : '');
        out.push({
          key: key, kind: 'anc', dept: 'obg', eye: '', status: 'advised',
          bmhId: m.bmhId, patient: m.patient, mobile: m.mobile, ageSex: m.ageSex, centre: m.centre, doctor: m.doctor,
          proc: it.call + ' — ' + it.when, item: it, reason: it.call, gaNow: m.gaNow, edd: m.edd, eddIso: m.eddIso, gravida: m.gravida,
          advisedDate: (typeof localDateKey === 'function' ? localDateKey(m.visitDate || '') : String(m.visitDate || '').slice(0, 10)) || '',
          ancStatus: statusText, bucket: closed ? 'closed' : bucket,
          dropped: !!(rec && rec.dropped)
        });
      });
    });
    out.sort(function (x, y) { return String(x.item.from).localeCompare(String(y.item.from)) || String(x.patient).localeCompare(String(y.patient)); });
    if (a) a.register(out);
    return out;
  }
  function filteredRows() {
    var a = api();
    var all = callRows();
    var c = a ? a.chosenCentre() : '';
    var inCentre = c && a ? all.filter(function (r) { return a.centreKey(r.centre) === c; }) : all;
    var f = window._bmhAncFilter;
    var counts = { now: 0, upcoming: 0, closed: 0, removed: 0 };
    inCentre.forEach(function (r) { if (r.dropped) counts.removed++; else counts[r.bucket]++; });
    var rows = inCentre.filter(function (r) { return f === 'removed' ? r.dropped : (!r.dropped && r.bucket === f); });
    return { all: all, rows: rows, counts: counts, centre: c };
  }
  function itemBadge(it) {
    return (it.parts || [it]).map(function (p) {
      var vac = p.group === 'vac';
      return '<span style="display:inline-block;margin:0 3px 2px 0;font-size:10px;font-weight:800;padding:2px 7px;border-radius:999px;background:' + (vac ? '#fff0f0;color:#c62828' : '#edf2ff;color:#1f3f99') + '">' + (vac ? '💉 ' : '🩻 ') + esc(p.call.replace(/ reminder$/, '')) + '</span>';
    }).join('');
  }
  function callOnHtml(r) {
    var today = todayIso();
    if (r.bucket === 'now' && r.item.callOn < today) return 'Today<div style="font-size:10px;color:var(--g1);font-weight:600">due since ' + esc(fmtShort(r.item.callOn)) + '</div>';
    return esc(fmt(r.item.callOn));
  }
  function renderAncCalls(el) {
    var a = api();
    try { if (a) a.ensureListening(); } catch (e) {}
    var d = filteredRows();
    var f = window._bmhAncFilter;
    var chip = function (v, label, n) {
      return '<button type="button" class="btn btn-xs ' + (f === v ? 'btn-blue' : 'btn-outline') + '" onclick="window._bmhAncFilter=\'' + v + '\';generateSurgeryReport()">' + label + ' <b>' + n + '</b></button>';
    };
    var centreChips = a ? a.centreChipsHtml(d.all.filter(function (r) { return !r.dropped && r.bucket !== 'closed'; }), d.centre) : '';
    el.innerHTML = '<div class="card">'
      + '<div class="card-hd"><div><div class="card-title">🤰 ANC Calls — ' + d.rows.length + ' shown</div>'
      + '<div class="card-sub">Reminder calls one week before each scan or injection · dates from EDD by USG, else LMP · delivered / delivery-booked mothers are left out</div></div>'
      + '<button class="btn btn-gold btn-xs" onclick="printSurgeryReportCurrent()">🖨️ Print</button></div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:10px">'
      + chip('now', '📞 Call now', d.counts.now) + chip('upcoming', '🗓 Next 30 days', d.counts.upcoming) + chip('closed', '✅ Called — no further call', d.counts.closed) + chip('removed', '🗑 Removed', d.counts.removed)
      + (centreChips ? '<span style="width:12px"></span>' + centreChips : '') + '</div>'
      + (d.rows.length ? '<div style="overflow-x:auto"><table><thead><tr><th>#</th><th>Call on</th><th>Reason for call</th><th>Due</th><th>Patient</th><th>Phone</th><th>Pregnancy</th><th>EDD</th><th>Doctor</th><th>Centre</th><th>Follow-up</th></tr></thead><tbody>'
        + d.rows.map(function (r, i) {
          var due = a && a.isDue(r.key);
          var callNow = r.bucket === 'now';
          return '<tr' + (due || (callNow && r.item.state === 'late' && !(a && a.record(r.key))) ? ' style="background:#fff1f0"' : '') + '><td>' + (i + 1) + '</td>'
            + '<td style="white-space:nowrap;font-weight:800;color:var(--bmh-blue)">' + callOnHtml(r) + '</td>'
            + '<td>' + itemBadge(r.item) + '<div style="font-size:10px;color:var(--g1);margin-top:1px">' + esc(r.item.when) + '</div></td>'
            + '<td style="font-weight:700;color:' + (r.item.state === 'late' ? '#c62828' : r.item.state === 'now' ? '#8a4200' : 'inherit') + ';white-space:nowrap">' + esc(r.ancStatus) + '</td>'
            + '<td>' + (a ? a.patientNameHtml(r) : esc(r.patient)) + '<div style="font-size:10px;color:var(--g1)">' + esc(r.bmhId) + ' · ' + esc(r.ageSex || '') + '</div></td>'
            + '<td style="white-space:nowrap">' + (r.mobile ? '<a href="tel:' + esc(String(r.mobile).replace(/[^0-9+]/g, '')) + '">' + esc(r.mobile) + '</a>' : '—') + '</td>'
            + '<td style="white-space:nowrap">' + esc(r.gaNow || '—') + '<div style="font-size:10px;color:var(--g1)">' + esc(r.gravida || '') + '</div></td>'
            + '<td style="white-space:nowrap">' + esc(r.edd || '—') + '</td>'
            + '<td>' + esc(r.doctor || '—') + '</td><td>' + esc(centreName(r.centre)) + '</td>'
            + '<td>' + (a ? a.followupCell(r) : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div style="padding:20px;text-align:center;color:var(--g1)">' + (f === 'now' ? 'No ANC reminder calls due right now.' : 'Nothing in this list.') + '</div>')
      + '</div>';
  }
  function ancCallsPrintHtml() {
    var a = api();
    var d = filteredRows();
    var titles = { now: 'Call now', upcoming: 'Next 30 days', closed: 'Called — no further call', removed: 'Removed' };
    return '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>*{box-sizing:border-box}body{font-family:Arial,sans-serif;padding:8mm;color:#111}table{width:100%;border-collapse:collapse}th,td{border:1px solid #d7dce5;padding:5px 6px;font-size:10.5px;vertical-align:top}th{background:#eef3fb;color:#1A3C6E;font-weight:900}.muted{color:#666;font-size:9.5px}@page{size:A4 landscape;margin:8mm}</style></head><body>'
      + '<div style="font-size:18px;font-weight:900;color:#1A3C6E">ANC Calls — ' + esc(titles[window._bmhAncFilter] || '') + ' (' + d.rows.length + ')' + (d.centre ? ' · ' + esc(centreName(d.centre)) : '') + '</div>'
      + '<div class="muted" style="margin:3px 0 10px">Printed ' + esc(fmt(todayIso())) + ' · reminder calls one week before each scan / injection</div>'
      + '<table><thead><tr><th>#</th><th>Call on</th><th>Reason for call</th><th>Due</th><th>Patient</th><th>BMSH ID</th><th>Phone</th><th>Pregnancy</th><th>EDD</th><th>Doctor</th><th>Last call</th><th>Response / remarks</th></tr></thead><tbody>'
      + d.rows.map(function (r, i) {
        var rec = a ? a.record(r.key) : null;
        var last = rec ? [rec.lastOutcome, rec.lastReason].filter(Boolean).join(' — ') : '';
        return '<tr><td>' + (i + 1) + '</td><td style="font-weight:800">' + esc(fmt(r.item.callOn)) + '</td><td style="font-weight:800">' + esc(r.item.call) + '</td><td>' + esc(r.ancStatus) + '</td><td style="font-weight:800">' + esc(r.patient) + '</td><td>' + esc(r.bmhId) + '</td><td>' + esc(r.mobile || '—') + '</td><td>' + esc(r.gaNow || '—') + '</td><td>' + esc(r.edd || '—') + '</td><td>' + esc(r.doctor || '—') + '</td><td>' + esc(last || '—') + '</td><td style="width:22%"></td></tr>';
      }).join('') + '</tbody></table></body></html>';
  }

  var origGen = window.generateSurgeryReport;
  if (typeof origGen === 'function') {
    window.generateSurgeryReport = function () {
      var src = (document.getElementById('rep-surg-source') || {}).value || '';
      var el = document.getElementById('rep-surgery-result');
      if (src !== 'anc' || !el) return origGen.apply(this, arguments);
      var lastOt = Number(window._bmhOTCasesLastReportRefreshAt || 0);
      if (!window._bmhAncWaitingOt && Date.now() - lastOt > 30000 && typeof refreshOTCasesOnceForReports === 'function') {
        window._bmhAncWaitingOt = true;
        el.innerHTML = '<div class="card"><div style="padding:18px;color:var(--g1);font-size:12px">Loading OT register to leave out delivered mothers...</div></div>';
        refreshOTCasesOnceForReports().then(function () { window._bmhAncWaitingOt = false; window.generateSurgeryReport(); }, function () { window._bmhAncWaitingOt = false; renderAncCalls(el); });
        return;
      }
      renderAncCalls(el);
    };
  }
  ['printSurgeryReportCurrent', 'openSurgeryReportWindow'].forEach(function (name) {
    var orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = function () {
      var src = (document.getElementById('rep-surg-source') || {}).value || '';
      if (src !== 'anc') return orig.apply(this, arguments);
      if (name === 'printSurgeryReportCurrent') { safePrint(ancCallsPrintHtml()); if (typeof showToast === 'function') showToast('ANC calls list ready to print ✓', 's'); return; }
      var w = window.open('', '_blank', 'width=1200,height=800');
      if (!w) { if (typeof showToast === 'function') showToast('Popup blocked — allow popups to open report window', 'w'); return; }
      w.document.write(ancCallsPrintHtml()); w.document.close();
    };
  });

  window.bmhAncSchedule = { items: ITEMS, basisFrom: basisFrom, schedule: schedule, pageHtml: printPartHtml, callRows: callRows, render: renderAncCalls };
})();
