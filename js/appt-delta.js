/* BMH — Appointments: download once, then only the changes (v7.5, Dr Varun 1 Dec).
 * Before: every page load on every computer downloaded all appointments from the last 45 days and all future ones
 * (4,389 appointments, 1.5 MB) — 138 MB on 1 Dec.
 * Now:
 *  • every save / edit / delete of an appointment (any screen) also writes a tiny change stamp
 *    appointmentsChanged/<key> = server time;
 *  • each computer keeps its copy of those appointments (IndexedDB "bmh-appt-delta"); on load it fetches only the
 *    appointments stamped since its last check, and while open it receives each change live (one appointment);
 *  • the first load of each day downloads the whole 45-day window once, as before (safety net for anything saved
 *    without a stamp, e.g. a computer still on an older version).
 * The screens get exactly the same data as before (same query, same snapshot), so booking, editing, the day view,
 * the dashboard and printing older dates are unchanged.
 * For the server to send only the new stamps, the rules should have "appointmentsChanged": { ".indexOn": ".value" }
 * (without it, everything still works; the small stamp list is downloaded whole).
 * Off switch (this browser): localStorage.setItem('bmh_appt_delta_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_appt_delta_off') === '1') return; } catch (e) {}
  if (!window.firebase || !firebase.database) return;
  var Q = firebase.database.Query.prototype, R = firebase.database.Reference.prototype;
  var prev = { on: Q.on, off: Q.off, once: Q.once, set: R.set, update: R.update, remove: R.remove, push: R.push };
  var ROOT = 'appointments', STAMPS = 'appointmentsChanged', MARGIN = 10 * 60e3, MAX_CHANGES = 800;
  var stats = window.BMH_APPT_DELTA = { mode: '', full: 0, changed: 0, live: 0, stamped: 0, fallback: 0 };

  function db() { return window.FBDB || firebase.database(); }
  function pathOf(ref) { try { return decodeURIComponent(new URL(ref.toString()).pathname).replace(/^\/+|\/+$/g, ''); } catch (e) { return ''; } }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var offset = 0;
  try { prev.on.call(db().ref('.info/serverTimeOffset'), 'value', function (s) { offset = Number(s.val()) || 0; }); } catch (e) {}
  function srvNow() { return Date.now() + offset; }

  // ── 1. stamp every appointment write ──
  function stampKeys(keys) {
    keys = keys.filter(function (k) { return k && !/[.#$\[\]]/.test(k); });
    if (!keys.length) return;
    var upd = {};
    keys.forEach(function (k) { upd[STAMPS + '/' + k] = firebase.database.ServerValue.TIMESTAMP; });
    stats.stamped += keys.length;
    try { prev.update.call(db().ref(), upd).catch(function () {}); } catch (e) {}
  }
  function keysFor(path, value, isUpdate) {
    var parts = path.split('/');
    if (parts[0] === ROOT) {
      if (parts.length >= 2) return [parts[1]];
      // a write at appointments itself
      return value && typeof value === 'object' ? Object.keys(value).map(function (k) { return k.split('/')[0]; }) : [];
    }
    if (path === '' && isUpdate && value && typeof value === 'object') { // root multi-path update
      return Object.keys(value).filter(function (k) { return k.split('/')[0] === ROOT && k.split('/').length >= 2; }).map(function (k) { return k.split('/')[1]; });
    }
    return [];
  }
  function after(p, keys) {
    if (!keys.length) return p;
    if (p && typeof p.then === 'function') p.then(function () { stampKeys(keys); }, function () {});
    else stampKeys(keys);
    return p;
  }
  R.set = function (value) { var path = pathOf(this); var keys = path.split('/')[0] === ROOT ? keysFor(path, value, false) : []; return after(prev.set.apply(this, arguments), keys); };
  R.update = function (value) { var path = pathOf(this); var keys = (path === '' || path.split('/')[0] === ROOT) ? keysFor(path, value, true) : []; return after(prev.update.apply(this, arguments), keys); };
  R.remove = function () { var path = pathOf(this); var keys = path.split('/')[0] === ROOT && path.split('/').length >= 2 ? [path.split('/')[1]] : []; return after(prev.remove.apply(this, arguments), keys); };
  R.push = function (value) {
    var r = prev.push.apply(this, arguments);
    try { if (pathOf(this) === ROOT && value !== undefined && r && r.key) after(r, [r.key]); } catch (e) {}
    return r;
  };

  // ── 2. the screens' appointment listener: served from this computer's copy ──
  function isWindowQuery(q) { // appointments ordered by date, from a start date, no end, no limit
    if (pathOf(q) !== ROOT || typeof q.queryIdentifier !== 'function') return null;
    var id; try { id = JSON.parse(q.queryIdentifier()); } catch (e) { return null; }
    if (!id || id.i !== 'date' || id.sp == null || id.ep != null || id.l != null) return null;
    return String(id.sp);
  }
  var dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      try { var q = indexedDB.open('bmh-appt-delta', 1); q.onupgradeneeded = function () { q.result.createObjectStore('c'); }; q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); }; } catch (e) { rej(e); }
    });
    return dbp;
  }
  function idbGet(k) { return idb().then(function (d) { return new Promise(function (res) { try { var r = d.transaction('c', 'readonly').objectStore('c').get(k); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; } catch (e) { res(null); } }); }).catch(function () { return null; }); }
  function idbPut(k, v) { return idb().then(function (d) { return new Promise(function (res) { try { var t = d.transaction('c', 'readwrite'); t.objectStore('c').put(v, k); t.oncomplete = res; t.onerror = res; t.onabort = res; } catch (e) { res(); } }); }).catch(function () {}); }

  var S = null; // { from, data, last, day }
  var SUBS = [];  // { cb, ctx, query }
  var READY = null, LIVE = false, saveT = null, deliverT = null;
  function trim() { if (!S) return; Object.keys(S.data).forEach(function (k) { var a = S.data[k]; if (!a || (a.date && String(a.date) < S.from)) delete S.data[k]; }); }
  function saveSoon() { clearTimeout(saveT); saveT = setTimeout(function () { if (S) idbPut('copy', { v: 1, from: S.from, data: S.data, last: S.last, day: S.day }); }, 1500); }
  function snap(q) { var d = clone(S ? S.data : {}); return { key: ROOT, ref: q, val: function () { return clone(d); }, exportVal: function () { return clone(d); }, exists: function () { return !!d && Object.keys(d).length > 0; }, forEach: function (f) { var ks = Object.keys(d || {}); for (var i = 0; i < ks.length; i++) { var k = ks[i], v = d[k]; if (f({ key: k, val: function () { return clone(v); }, exists: function () { return v != null; } }) === true) return true; } return false; }, numChildren: function () { return Object.keys(d || {}).length; } }; }
  function deliver() { clearTimeout(deliverT); deliverT = setTimeout(function () { SUBS.slice().forEach(function (s) { try { s.cb.call(s.ctx, snap(s.query)); } catch (e) { console.warn('[appt-delta] screen', e); } }); }, 250); }

  function full(q, from) {
    stats.full++; stats.mode = 'full';
    var t0 = srvNow();
    return prev.once.call(q, 'value').then(function (s) {
      S = { from: from, data: s.val() || {}, last: t0, day: today() };
      trim(); saveSoon();
    });
  }
  function fetchKeys(keys) {
    var i = 0;
    function next() {
      var batch = keys.slice(i, i + 40); i += 40;
      if (!batch.length) return Promise.resolve();
      return Promise.all(batch.map(function (k) {
        return prev.once.call(db().ref(ROOT + '/' + k), 'value').then(function (s) { var v = s.val(); if (v == null) delete S.data[k]; else S.data[k] = v; }, function () {});
      })).then(next);
    }
    return next();
  }
  function changesSince(since) {
    return prev.once.call(db().ref(STAMPS).orderByValue().startAt(since), 'value').then(function (s) {
      var keys = [], mx = since; s.forEach(function (c) { keys.push(c.key); var v = Number(c.val()) || 0; if (v > mx) mx = v; });
      return { keys: keys, max: mx };
    });
  }
  function start(q, from) {
    if (READY && S && S.from <= from) return READY;
    READY = idbGet('copy').then(function (c) {
      if (c && c.v === 1 && c.day === today() && c.from <= from && c.data && c.last) {
        S = { from: from, data: c.data, last: c.last, day: c.day }; trim();
        var t0 = srvNow();
        return changesSince(c.last - MARGIN).then(function (r) {
          if (r.keys.length > MAX_CHANGES) return full(q, from);
          stats.mode = 'changes'; stats.changed += r.keys.length;
          return fetchKeys(r.keys).then(function () { S.last = Math.max(t0, r.max); trim(); saveSoon(); });
        });
      }
      return full(q, from);
    }).then(function () { goLive(); return true; });
    READY.catch(function () { READY = null; });
    return READY;
  }
  function goLive() {
    if (LIVE) return; LIVE = true;
    var q = db().ref(STAMPS).orderByValue().startAt((S ? S.last : srvNow()) - MARGIN);
    var onStamp = function (c) {
      var k = c.key, v = Number(c.val()) || 0;
      if (S && v > S.last) S.last = v;
      prev.once.call(db().ref(ROOT + '/' + k), 'value').then(function (s) {
        if (!S) return;
        var a = s.val(), had = S.data[k];
        if (a == null) { if (had === undefined) return; delete S.data[k]; }
        else { if (a.date && String(a.date) < S.from && had === undefined) return; if (JSON.stringify(had) === JSON.stringify(a)) return; S.data[k] = a; }
        stats.live++; saveSoon(); deliver();
      }, function () {});
    };
    prev.on.call(q, 'child_added', onStamp, function (e) { console.warn('[appt-delta] stamps', e); });
    prev.on.call(q, 'child_changed', onStamp, function () {});
  }

  Q.on = function (evt, cb, a3, a4) {
    var from = evt === 'value' && typeof cb === 'function' ? isWindowQuery(this) : null;
    if (from == null) return prev.on.apply(this, arguments);
    var ctx = (a3 && typeof a3 === 'object') ? a3 : (a4 && typeof a4 === 'object' ? a4 : null);
    var cancel = typeof a3 === 'function' ? a3 : null;
    var self = this, rawArgs = arguments, sub = { cb: cb, ctx: ctx, query: this };
    SUBS.push(sub);
    start(this, from).then(function () {
      if (S && from > S.from) { S.from = from; trim(); saveSoon(); } // the 45-day window moved on a day
      if (SUBS.indexOf(sub) < 0) return;
      try { cb.call(ctx, snap(self)); } catch (e) { console.warn('[appt-delta] screen', e); }
    }, function (err) {
      console.warn('[appt-delta] falling back to the whole list', err);
      stats.fallback++;
      var i = SUBS.indexOf(sub); if (i >= 0) SUBS.splice(i, 1);
      prev.on.apply(self, rawArgs);
    });
    return cb;
  };
  Q.off = function (evt, cb) {
    if (isWindowQuery(this) != null) SUBS = SUBS.filter(function (s) { return (evt && evt !== 'value') || (cb && s.cb !== cb); });
    return prev.off.apply(this, arguments);
  };
})();
