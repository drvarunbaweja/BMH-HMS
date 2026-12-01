/* BMH — Consent-form library: kept for good on every computer, then only new / changed / removed forms (v7.6).
 * Dr Varun, 1 Dec: "let the consents also be stored indefinitely on every computer and then only the changes or
 * new consents". The library is 70 forms, 15.6 MB (scanned forms are large). Before: a computer downloaded all of
 * it whenever its saved copy was older than 7 (from v7.4: 30) days or anyone saved a form.
 * Now:
 *  • every save / edit / delete of a form (consentLibrary/<key>, any screen) also writes a tiny change stamp
 *    consentLibraryChanged/<key> = server time;
 *  • each computer keeps its copy permanently (IndexedDB "bmh-consent-delta"); every read of the whole library is
 *    answered from the copy after fetching only the forms stamped since its last check, plus a 2 KB check of which
 *    forms exist (catches a form added or removed without a stamp);
 *  • the screens get exactly the same library as before. Reading one form (consentLibrary/<id>) is unchanged.
 * Rules: "consentLibraryChanged": { ".indexOn": ".value" } (without it, everything still works; the small stamp
 * list is downloaded whole).
 * Off switch (this browser): localStorage.setItem('bmh_consent_delta_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_consent_delta_off') === '1') return; } catch (e) {}
  if (!window.firebase || !firebase.database) return;
  var Q = firebase.database.Query.prototype, R = firebase.database.Reference.prototype;
  var prev = { once: R.once, qonce: Q.once, set: R.set, update: R.update, remove: R.remove, push: R.push };
  var ROOT = 'consentLibrary', STAMPS = 'consentLibraryChanged', MARGIN = 10 * 60e3;
  var stats = window.BMH_CONSENT_DELTA = { full: 0, fromCopy: 0, fetched: 0, removed: 0, stamped: 0, fallback: 0 };

  function db() { return window.FBDB || firebase.database(); }
  function pathOf(ref) { try { return decodeURIComponent(new URL(ref.toString()).pathname).replace(/^\/+|\/+$/g, ''); } catch (e) { return ''; } }
  function baseUrl() { try { return db().ref().toString().replace(/\/+$/, ''); } catch (e) { return ''; } }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  var offset = 0;
  try { Q.on.call(db().ref('.info/serverTimeOffset'), 'value', function (s) { offset = Number(s.val()) || 0; }); } catch (e) {}
  function srvNow() { return Date.now() + offset; }

  // ── 1. stamp every write to a form ──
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
      return value && typeof value === 'object' ? Object.keys(value).map(function (k) { return k.split('/')[0]; }) : [];
    }
    if (path === '' && isUpdate && value && typeof value === 'object') {
      return Object.keys(value).filter(function (k) { var p = k.split('/'); return p[0] === ROOT && p.length >= 2; }).map(function (k) { return k.split('/')[1]; });
    }
    return [];
  }
  function after(p, keys) {
    if (!keys.length) return p;
    if (p && typeof p.then === 'function') p.then(function () { stampKeys(keys); }, function () {});
    else stampKeys(keys);
    return p;
  }
  R.set = function (value) { var path = pathOf(this); return after(prev.set.apply(this, arguments), path.split('/')[0] === ROOT ? keysFor(path, value, false) : []); };
  R.update = function (value) { var path = pathOf(this); return after(prev.update.apply(this, arguments), (path === '' || path.split('/')[0] === ROOT) ? keysFor(path, value, true) : []); };
  R.remove = function () { var path = pathOf(this), p = path.split('/'); return after(prev.remove.apply(this, arguments), p[0] === ROOT && p.length >= 2 ? [p[1]] : []); };
  R.push = function (value) {
    var r = prev.push.apply(this, arguments);
    try { if (pathOf(this) === ROOT && value !== undefined && r && r.key) after(r, [r.key]); } catch (e) {}
    return r;
  };

  // ── 2. whole-library reads: from this computer's permanent copy ──
  var dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      try { var q = indexedDB.open('bmh-consent-delta', 1); q.onupgradeneeded = function () { q.result.createObjectStore('c'); }; q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); }; } catch (e) { rej(e); }
    });
    return dbp;
  }
  function idbGet(k) { return idb().then(function (d) { return new Promise(function (res) { try { var r = d.transaction('c', 'readonly').objectStore('c').get(k); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; } catch (e) { res(null); } }); }).catch(function () { return null; }); }
  function idbPut(k, v) { return idb().then(function (d) { return new Promise(function (res) { try { var t = d.transaction('c', 'readwrite'); t.objectStore('c').put(v, k); t.oncomplete = res; t.onerror = res; t.onabort = res; } catch (e) { res(); } }); }).catch(function () {}); }

  var C = null;        // { data, last }
  var inflight = null;
  function fetchKeys(keys) {
    var i = 0;
    function next() {
      var batch = keys.slice(i, i + 10); i += 10;
      if (!batch.length) return Promise.resolve();
      return Promise.all(batch.map(function (k) {
        return prev.once.call(db().ref(ROOT + '/' + k), 'value').then(function (s) {
          var v = s.val(); stats.fetched++;
          if (v == null) { if (C.data[k] !== undefined) stats.removed++; delete C.data[k]; } else C.data[k] = v;
        });
      })).then(next);
    }
    return next();
  }
  function existingKeys() { // 2 KB: which forms exist now (catches anything saved without a stamp)
    var u = baseUrl(); if (!u || typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(u + '/' + ROOT + '.json?shallow=true').then(function (r) { return r.ok ? r.json() : null; }).then(function (o) { return o && typeof o === 'object' ? Object.keys(o) : (o === null ? [] : null); }).catch(function () { return null; });
  }
  function refresh() {
    var t0 = srvNow(), pending = {};
    var stampsP = Q.once.call(db().ref(STAMPS).orderByValue().startAt(C.last - MARGIN), 'value').then(function (s) {
      var keys = []; s.forEach(function (c) { var v = Number(c.val()) || 0; if (!C.seen[c.key] || C.seen[c.key] < v) { keys.push(c.key); pending[c.key] = v; } }); return keys;
    });
    return Promise.all([stampsP, existingKeys()]).then(function (r) {
      var keys = r[0], exist = r[1], want = {};
      keys.forEach(function (k) { want[k] = 1; });
      if (exist) {
        var ex = {}; exist.forEach(function (k) { ex[k] = 1; if (C.data[k] === undefined) want[k] = 1; });
        Object.keys(C.data).forEach(function (k) { if (!ex[k]) { delete C.data[k]; stats.removed++; } });
      }
      return fetchKeys(Object.keys(want));
    }).then(function () { Object.keys(pending).forEach(function (k) { C.seen[k] = pending[k]; }); C.last = t0; idbPut('copy', { v: 1, data: C.data, last: C.last, seen: C.seen }); });
  }
  function library() {
    if (inflight) return inflight;
    inflight = (C ? Promise.resolve(C) : idbGet('copy').then(function (c) { if (c && c.v === 1 && c.data && c.last) C = { data: c.data, last: c.last, seen: c.seen || {} }; return C; })).then(function (have) {
      if (have) { stats.fromCopy++; return refresh(); }
      stats.full++;
      var t0 = srvNow();
      return prev.once.call(db().ref(ROOT), 'value').then(function (s) {
        C = { data: s.val() || {}, last: t0, seen: {} };
        return idbPut('copy', { v: 1, data: C.data, last: C.last, seen: C.seen });
      });
    }).then(function () { return C.data; });
    var clear = function () { inflight = null; };
    inflight.then(clear, clear);
    return inflight;
  }
  function snap(ref, data) {
    var d = clone(data && Object.keys(data).length ? data : null);
    return { key: ROOT, ref: ref, val: function () { return clone(d); }, exportVal: function () { return clone(d); }, exists: function () { return d != null; },
      numChildren: function () { return d ? Object.keys(d).length : 0; }, hasChildren: function () { return !!d; },
      child: function (k) { var v = d ? d[k] : undefined; return { key: k, val: function () { return clone(v === undefined ? null : v); }, exists: function () { return v != null; } }; },
      forEach: function (f) { var ks = Object.keys(d || {}); for (var i = 0; i < ks.length; i++) { var k = ks[i], v = d[k]; if (f({ key: k, val: function () { return clone(v); }, exists: function () { return v != null; } }) === true) return true; } return false; } };
  }
  R.once = function (evt, success, failure) {
    var isDefault = !this.queryIdentifier || this.queryIdentifier() === 'default';
    if (evt !== 'value' || !isDefault || pathOf(this) !== ROOT) return prev.once.apply(this, arguments);
    var ref = this, rawArgs = arguments;
    var p = library().then(function (data) { return snap(ref, data); }, function (e) {
      console.warn('[consent-delta] reading the whole library as before', e);
      stats.fallback++;
      return prev.once.apply(ref, rawArgs);
    });
    if (typeof success === 'function') p.then(function (s) { success(s); }, function (e) { if (typeof failure === 'function') failure(e); });
    return p;
  };
})();
