/* BMH — OT surgeon list.
 * The Surgeon boxes in the OT module (Add / Edit case, Operative Notes) and the "All Surgeons" filter share one list:
 * the hospital's doctors, any surgeon names added with the + button, and any surgeon already on an OT case.
 * Names added with + are saved for everyone (settings/otSurgeons/<key>), one entry each, so two people adding names
 * at the same time never overwrite each other.
 */
(function () {
  'use strict';
  var DEFAULTS = ['Dr. Varun Baweja', 'Dr. Namrata Baweja', 'Dr. Geeta Baweja', 'Dr. Tarun Baweja', 'Dr. Pooja Baweja'];
  var SELECTS = ['ot-add-surgeon', 'ot-notes-surgeon'];
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('bmh_ot_surgeons') || '{}') || {}; } catch (e) { saved = {}; }

  function clean(n) {
    var s = String(n || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/^dr\.?\s*/i, 'Dr. ');
    return s.replace(/(^|\s)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
  }
  function keyOf(n) { return String(n || '').toLowerCase().replace(/^dr\.?\s*/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'x'; }
  function caseSurgeons() {
    var out = [];
    try { (OT_CASES || []).forEach(function (c) { if (c && c.surgeon) out.push(String(c.surgeon).split('·')[0].trim()); }); } catch (e) {}
    return out;
  }
  function names() {
    var seen = {}, list = [];
    DEFAULTS.concat(Object.keys(saved).map(function (k) { return saved[k]; }), caseSurgeons()).forEach(function (n) {
      n = String(n || '').trim(); if (!n) return;
      var k = keyOf(n); if (seen[k]) return; seen[k] = 1; list.push(n);
    });
    return list;
  }
  function fillSelect(sel, withAll) {
    if (!sel) return;
    var cur = sel.value, list = names();
    if (cur && list.every(function (n) { return keyOf(n) !== keyOf(cur); })) list.push(cur);
    var want = (withAll ? ['All Surgeons'] : []).concat(list).join('|');
    var have = [].map.call(sel.options, function (o) { return o.value || o.text; }).join('|');
    if (want === have) return;
    sel.innerHTML = (withAll ? '<option value="">All Surgeons</option>' : '') + list.map(function (n) {
      var e = n.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      return '<option value="' + e + '">' + e + '</option>';
    }).join('');
    if (cur) sel.value = cur;
  }
  function fillAll() {
    SELECTS.forEach(function (id) { fillSelect(document.getElementById(id), false); });
    fillSelect(document.getElementById('ot-surgeon-sel'), true);
  }
  window.bmhOtSurgeonNames = names;
  window.bmhFillOtSurgeons = fillAll;

  // + : add a surgeon name, save it for everyone, and select it in the box it was added from
  window.bmhAddOtSurgeon = function (selectId) {
    var n = clean(window.prompt('Surgeon name to add (e.g. Dr. Harpreet Singh):') || '');
    if (!n) return;
    var k = keyOf(n);
    var exists = names().some(function (x) { return keyOf(x) === k; });
    if (!exists) {
      saved[k] = n;
      try { localStorage.setItem('bmh_ot_surgeons', JSON.stringify(saved)); } catch (e) {}
      try { if (window.FBDB) window.FBDB.ref('settings/otSurgeons/' + k).set(n).catch(function () {}); } catch (e) {}
    } else {
      n = names().filter(function (x) { return keyOf(x) === k; })[0];
    }
    fillAll();
    var sel = document.getElementById(selectId); if (sel) { sel.value = n; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    try { showToast(exists ? n + ' is already in the list — selected' : n + ' added to the surgeon list ✓', 's'); } catch (e) {}
  };

  function listen() {
    if (!window.FBDB) return setTimeout(listen, 1500);
    try {
      window.FBDB.ref('settings/otSurgeons').on('value', function (snap) {
        var v = snap.val() || {}; saved = {};
        Object.keys(v).forEach(function (k) { if (v[k]) saved[k] = String(v[k]); });
        try { localStorage.setItem('bmh_ot_surgeons', JSON.stringify(saved)); } catch (e) {}
        fillAll();
      }, function () {});
    } catch (e) {}
  }

  // keep the boxes filled: before they open, and whenever the OT list redraws (so a case's surgeon is always an option)
  document.addEventListener('focusin', function (ev) { var id = ev.target && ev.target.id; if (id && (SELECTS.indexOf(id) !== -1 || id === 'ot-surgeon-sel')) fillAll(); }, true);
  document.addEventListener('mousedown', function (ev) { var id = ev.target && ev.target.id; if (id && (SELECTS.indexOf(id) !== -1 || id === 'ot-surgeon-sel')) fillAll(); }, true);
  function wrap(name) {
    var f = window[name]; if (typeof f !== 'function' || f.__bmhOtSurg) return !!(f && f.__bmhOtSurg);
    var w = function () { try { fillAll(); } catch (e) {} var r = f.apply(this, arguments); try { fillAll(); } catch (e) {} return r; };
    w.__bmhOtSurg = true; window[name] = w; return true;
  }
  var tries = 0;
  (function hook() {
    var a = wrap('renderOTList'), b = wrap('openOTCase'), c = wrap('openOTAddModal');
    fillAll();
    if (!(a && b && c) && ++tries < 30) setTimeout(hook, 1000);
  })();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { fillAll(); listen(); }); else { fillAll(); listen(); }
})();
