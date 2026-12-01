/* BMH — drug list: download once, then only the changes (v5.4, Dr Varun 29 Nov).
 *
 * Before: every computer downloaded the whole drug list (2,390 drugs, ~420 KB) again each time ANY computer saved
 * it — and computers re-saved the whole list after merging it with their own older copy, so on 27 Nov the list
 * travelled 660 MB although only 3 drugs changed.
 *
 * Now (same method as the billing record, v210):
 *  • Every computer keeps the drug list permanently (IndexedDB 'bmh-drug-delta').
 *  • Every save also adds a small change note to `drugLog` holding ONLY the drugs added, changed or removed (by
 *    _id); other computers download just those notes.
 *  • The whole `drugLibrary` list is still written on every save as before (uploads are free), with its version
 *    stamps (drugLibraryMeta, bmhCacheMeta), so rollback is instant and old-version computers keep working; their
 *    saves are noticed through the stamp and merged into the notes by one updated computer.
 *  • A drug is removed only if this computer's screens had it and removed it; a save missing more than half of
 *    the list removes nothing; a removal note keeps the removed drug.
 *  • The drug screens see exactly the same list as before.
 * Off switch (this browser only): localStorage.setItem('bmh_drug_delta_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_drug_delta_off') === '1') return; } catch (e) {}
  if (!window.firebase || !firebase.database || !firebase.database.Reference) return;
  var R = firebase.database.Reference.prototype;
  if (R.__bmhDrugDelta) return;
  R.__bmhDrugDelta = true;

  var ROOT = 'drugLibrary', LOG = 'drugLog', META = 'drugLibraryMeta', PART = 'list';
  var MAX_COPY_AGE = Infinity; // kept for good; only changes are downloaded
  var prev = { once: R.once, on: R.on, off: R.off, set: R.set, update: R.update };
  var stats = { boot: 0, fromCopy: 0, logIn: 0, logOut: 0, rowsOut: 0, foreign: 0, held: 0 };

  // ── helpers ──
  function pathOf(ref) { try { return decodeURIComponent(new URL(ref.toString()).pathname).replace(/^\/+|\/+$/g, ''); } catch (e) { return ''; } }
  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  // what the database would keep (no null / undefined / empty arrays or objects), keys sorted, for comparing
  function norm(x) {
    if (x === null || x === undefined || typeof x === 'function') return undefined;
    if (typeof x === 'number') return isFinite(x) ? x : undefined;
    if (typeof x !== 'object') return x;
    if (Array.isArray(x)) { var a = x.map(norm).filter(function (v) { return v !== undefined; }); return a.length ? a : undefined; }
    var o = {}, ks = Object.keys(x).sort(), any = false;
    ks.forEach(function (k) { var v = norm(x[k]); if (v !== undefined) { o[k] = v; any = true; } });
    return any ? o : undefined;
  }
  function same(a, b) { return JSON.stringify(norm(a)) === JSON.stringify(norm(b)); }
  function db() { return window.FBDB || firebase.database(); }
  function newKey() { return db().ref(LOG).push().key; }

  // ── the record, kept as parts → rows ──
  // M.parts[part] = { mode: 'rows', order: [key…], rows: {key: row} }  (arrays whose rows all have a unique id,
  //                   and patientCharges, keyed by patient)
  //               | { mode: 'whole', value: any }                      (anything else, e.g. officeBillCategories)
  // M.meta = { updatedAt, updatedBy }
  // RK[part + '\u0001' + key] = push key of the last change note applied to that row ('' = from the whole record)
  var M = null, RK = {}, LASTKEY = '', KNOWN_T = {}, COPY_AT = 0;
  var DELIVERED = {};   // part -> {key: 1} rows the billing screens have been handed
  function rk(part, key) { return part + '\u0001' + key; }
  function rowKeyOf(r) { return r && typeof r === 'object' && r._id != null && r._id !== '' ? 'id:' + String(r._id) : null; }
  function splitPart(part, v) {
    if (part === 'patientCharges' && v && typeof v === 'object' && !Array.isArray(v)) {
      var p = { mode: 'rows', order: [], rows: {} };
      Object.keys(v).forEach(function (k) { if (v[k] == null) return; p.order.push(k); p.rows[k] = v[k]; });
      return p;
    }
    if (Array.isArray(v)) {
      var rows = {}, order = [], ok = true;
      v.forEach(function (r) { if (!ok || r == null) return; var k = rowKeyOf(r); if (!k || rows[k]) { ok = false; return; } rows[k] = r; order.push(k); });
      if (ok) return { mode: 'rows', order: order, rows: rows, arr: true };
    }
    return { mode: 'whole', value: v };
  }
  function joinPart(p) {
    if (!p) return undefined;
    if (p.mode === 'whole') return clone(p.value);
    if (!p.arr) { var o = {}; p.order.forEach(function (k) { if (p.rows[k] != null) o[k] = p.rows[k]; }); return clone(o); }
    return clone(p.order.map(function (k) { return p.rows[k]; }).filter(function (r) { return r != null; }));
  }
  function asList(rec) {
    if (Array.isArray(rec)) return rec.filter(Boolean);
    if (rec && typeof rec === 'object') return Object.keys(rec).sort().map(function (k) { return rec[k]; }).filter(function (r) { return r && typeof r === 'object'; });
    return [];
  }
  function fromRecord(rec) { return { parts: { list: splitPart(PART, asList(rec)) }, meta: {} }; }
  function toRecord(m) { var v = m && m.parts && m.parts.list ? joinPart(m.parts.list) : []; return Array.isArray(v) ? v : asList(v); }
  function markDelivered() {
    DELIVERED = {};
    Object.keys(M.parts).forEach(function (part) {
      var p = M.parts[part]; if (p.mode !== 'rows') return;
      var d = DELIVERED[part] = {}; p.order.forEach(function (k) { if (p.rows[k] != null) d[k] = 1; });
    });
  }
  function partsCount(p) { return p && p.mode === 'rows' ? p.order.filter(function (k) { return p.rows[k] != null; }).length : 0; }

  // apply one row change; returns true if the copy changed
  function applyRow(part, key, row, removed, pkey) {
    var p = M.parts[part];
    if (key === '*') { // whole part
      if (pkey && (RK[rk(part, '*')] || '') > pkey) return false;
      RK[rk(part, '*')] = pkey || '';
      var np = splitPart(part, row);
      if (p && same(joinPart(p), joinPart(np))) return false;
      M.parts[part] = np; return true;
    }
    if (!p || (p.mode === 'whole' && p.value == null)) {
      p = M.parts[part] = { mode: 'rows', order: [], rows: {}, arr: part !== 'patientCharges' };
    } else if (p.mode !== 'rows') {
      var sp = splitPart(part, p.value);
      if (sp.mode === 'rows') p = M.parts[part] = sp;
      else return applyInWhole(p, part, key, row, removed, pkey);
    }
    var id = rk(part, key);
    if (pkey && (RK[id] || '') > pkey) return false; // a later change of this row is already applied
    RK[id] = pkey || RK[id] || '';
    if (removed) {
      if (p.rows[key] == null) return false;
      delete p.rows[key]; p.order = p.order.filter(function (k) { return k !== key; }); return true;
    }
    if (p.rows[key] != null && same(p.rows[key], row)) return false;
    if (p.rows[key] == null) p.order.push(key);
    p.rows[key] = clone(row); return true;
  }

  // a row change for a list that is kept whole (some rows without an id): change it inside the list
  function applyInWhole(p, part, key, row, removed, pkey) {
    var id = rk(part, key);
    if (pkey && (RK[id] || '') > pkey) return false;
    RK[id] = pkey || RK[id] || '';
    if (!Array.isArray(p.value)) p.value = [];
    var i = -1; p.value.forEach(function (r, j) { if (i < 0 && rowKeyOf(r) === key) i = j; });
    if (removed) { if (i < 0) return false; p.value.splice(i, 1); return true; }
    if (i >= 0 && same(p.value[i], row)) return false;
    if (i >= 0) p.value[i] = clone(row); else p.value.push(clone(row));
    return true;
  }

  // ── saved copy on this computer ──
  var IDB = null;
  function idb() {
    if (IDB) return IDB;
    IDB = new Promise(function (res) {
      try {
        var rq = indexedDB.open('bmh-drug-delta', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { res(null); };
      } catch (e) { res(null); }
    });
    return IDB;
  }
  function idbGet(k) { return idb().then(function (d) { if (!d) return null; return new Promise(function (res) { try { var r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; } catch (e) { res(null); } }); }); }
  function idbPut(k, v) { return idb().then(function (d) { if (!d) return; return new Promise(function (res) { try { var t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; } catch (e) { res(); } }); }); }
  var saveT = null;
  function saveSoon() {
    clearTimeout(saveT);
    saveT = setTimeout(function () {
      if (!M || !PERSIST) return;
      var ks = Object.keys(KNOWN_T); if (ks.length > 1000) { ks.sort(function (a, b) { return Number(a) - Number(b); }).slice(0, ks.length - 500).forEach(function (k) { delete KNOWN_T[k]; }); }
      idbPut('copy', { v: 1, at: COPY_AT, lastKey: LASTKEY, rec: toRecord(M), rk: RK, known: KNOWN_T });
    }, 1500);
  }

  // ── start: saved copy, or one full download; then follow the change notes ──
  var READY = null;
  function start() {
    if (READY) return READY;
    PERSIST = true;
    READY = (PERSIST ? idbGet('copy') : Promise.resolve(null)).then(function (c) {
      if (c && c.v === 1 && c.rec && c.at && Date.now() - c.at < MAX_COPY_AGE) {
        M = fromRecord(c.rec); RK = c.rk || {}; LASTKEY = c.lastKey || ''; KNOWN_T = c.known || {}; COPY_AT = c.at;
        stats.fromCopy++;
        return true;
      }
      return boot();
    }).then(function () {
      follow(); watchStamp(); watchDeleted(); return true;
    });
    return READY;
  }
  function boot() {
    stats.boot++;
    // note where the change notes stand BEFORE reading the record, so nothing saved in between is missed
    return firebase.database.Query.prototype.once.call(db().ref(LOG).orderByKey().limitToLast(1), 'value').then(function (s) {
      var k = ''; s.forEach(function (c) { k = c.key; });
      return Promise.all([firebase.database.Query.prototype.once.call(db().ref(ROOT), 'value'), firebase.database.Query.prototype.once.call(db().ref(META), 'value')]).then(function (r) {
        M = fromRecord(r[0].val()); RK = {}; KNOWN_T = {}; LASTKEY = k; COPY_AT = Date.now();
        var mt = r[1].val() && r[1].val().updatedAt; if (mt) { M.meta.updatedAt = mt; KNOWN_T[String(mt)] = 1; }
        saveSoon();
      });
    });
  }
  var FOLLOWING = false;
  function follow() {
    if (FOLLOWING) return; FOLLOWING = true;
    var q = db().ref(LOG).orderByKey();
    if (LASTKEY) q = q.startAfter(LASTKEY);
    firebase.database.Query.prototype.on.call(q, 'child_added', function (s) {
      var e = s.val() || {}, key = s.key, changed = false;
      if (key > LASTKEY) LASTKEY = key;
      if (e.t) KNOWN_T[String(e.t)] = 1;
      if (e.ft) KNOWN_T[String(e.ft)] = 1;
      (Array.isArray(e.c) ? e.c : []).forEach(function (c) {
        if (!c || !c.p || c.k == null) return;
        if (applyRow(c.p, String(c.k), c.d, !!c.x, key)) changed = true;
      });
      if (e.t && Number(e.t) > Number(M.meta.updatedAt || 0)) { M.meta.updatedAt = e.t; if (e.by) M.meta.updatedBy = e.by; }
      stats.logIn++;
      saveSoon();
      if (changed) deliverSoon();
    }, function (err) { console.warn('[drug-delta] change notes', err); });
  }

  // ── computers still on the old version: they write only the whole record ──
  var foreignT = null, LATEST_T = null, rootSetAt = 0;
  function watchStamp() {
    prev.on.call(db().ref(META + '/updatedAt'), 'value', function (s) {
      var t = s.val(); if (!t) return;
      LATEST_T = String(t);
      if (KNOWN_T[String(t)]) { clearTimeout(foreignT); return; } // (not compared by time: computer clocks differ)
      clearTimeout(foreignT);
      // give its change note (if it came from an updated computer) time to arrive; spread computers out
      foreignT = setTimeout(function () { checkForeign(t); }, 4000 + Math.floor(Math.random() * 6000));
    }, function () {});
  }
  function checkForeign(t) {
    if (KNOWN_T[String(t)]) return;
    // v7.3: the stamp has since moved on to one from an updated computer (its whole list replaced the one behind
    // this stamp), so there is nothing to merge — no whole-list download
    if (LATEST_T && LATEST_T !== String(t) && KNOWN_T[LATEST_T]) { stats.foreignSkipped = (stats.foreignSkipped || 0) + 1; return; }
    stats.foreign++;
    firebase.database.Query.prototype.once.call(db().ref(ROOT), 'value').then(function (snap) {
      if (KNOWN_T[String(t)]) return;
      var rec = snap.val(); var fm = fromRecord(rec), out = [];
      KNOWN_T[String(t)] = 1;
      Object.keys(fm.parts).forEach(function (part) {
        var fp = fm.parts[part], p = M.parts[part];
        if (fp.mode === 'rows' && (!p || p.mode === 'rows')) {
          fp.order.forEach(function (k) {
            var r = fp.rows[k]; if (p && p.rows[k] != null && same(p.rows[k], r)) return;
            if (p && p.rows[k] == null && RK[rk(part, k)] && RK[rk(part, k)] !== '') {
              // removed here after a change note: a stale copy elsewhere must not bring it back
              return;
            }
            out.push({ p: part, k: k, d: r });
          });
        } else if (!p || !same(joinPart(p), joinPart(fp))) {
          out.push({ p: part, k: '*', d: joinPart(fp) });
        }
        // rows missing from that record are kept (never removed because a stale copy lacks them)
      });
      if (!out.length) return;
      var key = newKey(), te = Date.now(), upd = {};
      upd[LOG + '/' + key] = clean({ t: te, by: 'old-version computer', src: 'old-version save', ft: t, c: out });
      KNOWN_T[String(te)] = 1;
      out.forEach(function (c) { applyRow(c.p, c.k, c.d, false, key); });
      stats.logOut++; stats.rowsOut += out.length;
      prev.update.call(db().ref(), upd).catch(function (e) { console.warn('[drug-delta] old-version merge', e); });
      saveSoon(); deliverSoon();
    }).catch(function (e) { console.warn('[drug-delta] old-version check', e); });
  }
  function clean(x) { return JSON.parse(JSON.stringify(x, function (k, v) { return (typeof v === 'number' && !isFinite(v)) ? null : v; })); }

  // ── handing the record to the billing screens ──
  var LISTENERS = []; // {cb, ctx}
  function snapOf(rec, key) {
    return {
      key: key, val: function () { return clone(rec); }, exportVal: function () { return clone(rec); },
      exists: function () { return rec != null; },
      child: function (p) { var v = rec; String(p).split('/').forEach(function (s) { v = v == null ? undefined : v[s]; }); return snapOf(v === undefined ? null : v, String(p).split('/').pop()); },
      forEach: function (fn) { if (!rec || typeof rec !== 'object') return false; return Object.keys(rec).some(function (k) { return fn(snapOf(rec[k], k)) === true; }); },
      hasChildren: function () { return !!rec && typeof rec === 'object' && Object.keys(rec).length > 0; },
      numChildren: function () { return rec && typeof rec === 'object' ? Object.keys(rec).length : 0; },
      ref: db().ref(key === ROOT ? ROOT : ROOT + '/' + key)
    };
  }
  function current() { var rec = toRecord(M); markDelivered(); return snapOf(rec, ROOT); }
  var delT = null;
  var lastExtraDeliver = 0;
  function deliverOnce() { if (Date.now() - lastExtraDeliver < 60000) return; lastExtraDeliver = Date.now(); deliverSoon(); }
  function deliverSoon() {
    clearTimeout(delT);
    delT = setTimeout(function () {
      if (!LISTENERS.length) return;
      var s = current();
      LISTENERS.slice().forEach(function (l) { try { l.cb.call(l.ctx || null, s); } catch (e) { console.warn('[drug-delta] screen', e); } });
    }, 300);
  }

  // ── a save from the drug screens: send only what really changed ──
  // v5.x (30 Nov): the same drug can carry different _ids on different computers, and computers disagreed about
  // which drugs were deleted, so drugs were removed and added back in turn (244 MB of notes on 30 Nov). Now:
  //  • a drug is matched by trade + generic + department as well as by _id — another _id for the same drug is not
  //    a change, and an edit is applied to the drug's existing _id;
  //  • a drug is removed only when it is on the shared deleted-drug list (drugLibraryDeletedKeys, the list the
  //    delete button fills), and a drug on that list is never added back;
  //  • a save missing more than half of the list removes nothing (as before).
  var SRV_DEL = [];
  function localDeleted() {
    var a = window._bmhDeletedDrugLibraryKeys;
    if (!Array.isArray(a)) { try { a = JSON.parse(localStorage.getItem('bmh_deleted_drug_library_keys') || '[]'); } catch (e) { a = []; } }
    var set = {}; (Array.isArray(a) ? a : []).forEach(function (k) { k = String(k || '').trim(); if (k) set[k] = 1; }); return set;
  }
  function serverDeleted() { var set = {}; SRV_DEL.forEach(function (k) { k = String(k || '').trim(); if (k) set[k] = 1; }); return set; }
  // Drugs whose default dose/duration was just taken from a prescription saved on this computer.
  var REMEMBERED = [];
  function wrapRemember() {
    var f = window.rememberRxLibraryFromRows;
    if (typeof f !== 'function' || f.__drugDelta) return;
    var w = function (deptKey, rows) {
      var now = Date.now();
      (Array.isArray(rows) ? rows : []).forEach(function (r) {
        if (!r) return;
        REMEMBERED.push({ t: now, trade: String(r.trade || r.brand || '').trim().toLowerCase(), generic: String(r.generic || r.name || '').trim().toLowerCase() });
      });
      REMEMBERED = REMEMBERED.filter(function (x) { return now - x.t < 120000; });
      return f.apply(this, arguments);
    };
    w.__drugDelta = true;
    window.rememberRxLibraryFromRows = w;
  }
  try { if (typeof document !== 'undefined' && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrapRemember); else setTimeout(wrapRemember, 0); } catch (e) {}
  function justPrescribed(r) {
    var now = Date.now(), tr = String(r.trade || '').trim().toLowerCase(), ge = String(r.generic || '').trim().toLowerCase();
    return REMEMBERED.some(function (x) { return now - x.t < 120000 && ((x.trade && (x.trade === tr || x.trade === ge)) || (x.generic && (x.generic === ge || x.generic === tr))); });
  }
  // A changed drug is taken only if it is newer (edited in Settings) or was just prescribed on this computer.
  // An older copy that a computer still keeps is not sent back.
  function isNewer(r, srv) { return Number(r._updatedAt || 0) > Number((srv && srv._updatedAt) || 0); }
  function delKey(r) { // the key the delete button uses
    if (typeof window.getDrugLibraryIdentityKey === 'function') { try { return window.getDrugLibraryIdentityKey(r); } catch (e) {} }
    return [String(r.trade || r.brand || r.name || '').trim().toLowerCase(), String(r.generic || r.name || r.trade || '').trim().toLowerCase()].join('|');
  }
  function drugKey(r) { return [String(r.trade || r.brand || r.name || '').trim().toLowerCase(), String(r.generic || r.name || r.trade || '').trim().toLowerCase(), String(r.dept || 'All').trim().toLowerCase()].join('|'); }
  function sameDrug(a, b) { var x = Object.assign({}, a), y = Object.assign({}, b); delete x._id; delete y._id; delete x._updatedAt; delete y._updatedAt; return same(x, y); }
  var delWatch = false;
  function watchDeleted() {
    if (delWatch) return; delWatch = true;
    try { prev.on.call(db().ref('drugLibraryDeletedKeys'), 'value', function (sn) { var v = sn.val(); SRV_DEL = Array.isArray(v) ? v.filter(Boolean) : (v && typeof v === 'object' ? Object.values(v).filter(Boolean) : []); }, function () {}); } catch (e) {}
  }
  function save(value, by, tries) {
    watchDeleted(); wrapRemember();
    var changes = [], held = false, extra = false, skipped = 0, waitDel = false;
    var LDEL = localDeleted(), SDEL = serverDeleted();
    var np = splitPart(PART, clone(asList(value))), p = M.parts[PART];
    if (np.mode === 'rows' && p && p.mode === 'rows') {
      var srvByKey = {}, newByKey = {};
      p.order.forEach(function (k) { var r = p.rows[k]; if (r != null) srvByKey[drugKey(r)] = k; });
      np.order.forEach(function (k) { newByKey[drugKey(np.rows[k])] = k; });
      np.order.forEach(function (k) {
        var r = np.rows[k];
        if (LDEL[delKey(r)]) { skipped++; return; }             // a deleted drug is never added back
        var ek = p.rows[k] != null ? k : srvByKey[drugKey(r)];  // the same drug, by _id or by name + generic + department
        if (ek == null) { changes.push({ p: PART, k: k, d: r }); return; } // a new drug
        var cur = p.rows[ek];
        if (sameDrug(cur, r)) { skipped++; return; }
        if (!isNewer(r, cur) && !justPrescribed(r)) { skipped++; return; } // an older copy: not sent back
        var upd = clone(r); upd._id = cur._id;
        if (!isNewer(r, cur)) upd._updatedAt = Date.now(); // stamped so every computer takes the new default
        changes.push({ p: PART, k: ek, d: upd });
      });
      var gone = p.order.filter(function (k) {
        var r = p.rows[k]; if (r == null || np.rows[k] != null) return false;
        if (newByKey[drugKey(r)]) return false;                // still there under another _id
        if (LDEL[delKey(r)] && !SDEL[delKey(r)]) { waitDel = true; return false; } // just deleted here: removed once the shared list has it
        if (!(LDEL[delKey(r)] && SDEL[delKey(r)])) { extra = true; return false; } // not deleted: kept
        return true;
      });
      var n = partsCount(p);
      if (gone.length && n >= 10 && gone.length > n * 0.5) { held = true; stats.held++; console.warn('[drug-delta] ' + gone.length + ' of ' + n + ' drugs missing from this save — not removed'); }
      else gone.forEach(function (k) { changes.push({ p: PART, k: k, x: 1, d: p.rows[k] }); });
    } else if (!p || !same(joinPart(p), joinPart(np))) {
      if (p && p.mode === 'rows' && np.mode !== 'rows' && partsCount(p) >= 10 && asList(value).length < partsCount(p) * 0.5) { held = true; stats.held++; }
      else changes.push({ p: PART, k: '*', d: joinPart(np) });
    }
    stats.skipped = (stats.skipped || 0) + skipped;
    if (waitDel && (tries || 0) < 3) setTimeout(function () { start().then(function () { save(value, by, (tries || 0) + 1); }); }, 5000);
    if (!changes.length) {               // nothing new: nothing is written (the screens' meta stamp is skipped too)
      lastSaveAt = Date.now(); stats.noWrite = (stats.noWrite || 0) + 1;
      if (held || extra) deliverOnce();
      return Promise.resolve();
    }
    var key = newKey(), t = Date.now();
    changes.forEach(function (c) {
      applyRow(c.p, c.k, c.x ? null : c.d, !!c.x, key);
      if (c.x && DELIVERED[c.p]) delete DELIVERED[c.p][c.k];
      if (!c.x && c.k !== '*') (DELIVERED[c.p] = DELIVERED[c.p] || {})[c.k] = 1;
    });
    M.meta.updatedAt = t; var who = (window.CURRENT_USER && (window.CURRENT_USER.name || window.CURRENT_USER.username)) || '';
    KNOWN_T[String(t)] = 1; lastSaveAt = Date.now();
    var upd = {};
    upd[ROOT] = clean(toRecord(M)); // the whole list, as before (with every drug this computer knows of)
    upd[META] = { updatedAt: t };   // the version stamps old-version computers watch
    upd['bmhCacheMeta/' + ROOT] = firebase.database.ServerValue.TIMESTAMP;
    if (changes.length) {
      upd[LOG + '/' + key] = clean({ t: t, by: who, c: changes });
      if (key > LASTKEY) LASTKEY = key;
      stats.logOut++; stats.rowsOut += changes.length;
    }
    saveSoon();
    if (held || extra || changes.length) deliverSoon();
    return prev.update.call(db().ref(), upd);
  }

  var lastSaveAt = 0;
  function useDelta() { return true; }
  var PERSIST = true;

  // ── wrap the database calls for `drugLibrary` ──
  function partOf(path) { return path === ROOT ? '' : null; }
  function args(a) { // once/on(eventType, cb?, cancelOrCtx?, ctx?)
    var cb = typeof a[1] === 'function' ? a[1] : null, cancel = null, ctx = null;
    if (typeof a[2] === 'function') { cancel = a[2]; ctx = a[3] || null; } else if (a[2] && typeof a[2] === 'object') ctx = a[2];
    return { type: a[0], cb: cb, cancel: cancel, ctx: ctx };
  }

  R.once = function () {
    var part = partOf(pathOf(this)), a = args(arguments);
    if (part === null || a.type !== 'value' || !useDelta()) return prev.once.apply(this, arguments);
    var self = this, rawArgs = arguments;
    return start().then(function () {
      var s = current(part);
      if (a.cb) { try { a.cb.call(a.ctx, s); } catch (e) { console.warn('[drug-delta]', e); } }
      return s;
    }, function (err) {
      console.warn('[drug-delta] start failed; reading the whole record as before', err);
      return prev.once.apply(self, rawArgs);
    });
  };
  R.on = function () {
    var path = pathOf(this), part = partOf(path), a = args(arguments);
    if (part !== '' || a.type !== 'value' || !a.cb || !useDelta()) return prev.on.apply(this, arguments);
    var l = { cb: a.cb, ctx: a.ctx };
    LISTENERS.push(l);
    start().then(function () {
      if (LISTENERS.indexOf(l) < 0) return;
      try { l.cb.call(l.ctx, current()); } catch (e) { console.warn('[drug-delta] screen', e); }
    }, function (err) {
      console.warn('[drug-delta] start failed; listening to the whole record as before', err);
      var i = LISTENERS.indexOf(l); if (i >= 0) LISTENERS.splice(i, 1);
      prev.on.call(db().ref(ROOT), 'value', l.cb, a.cancel, l.ctx);
    });
    return a.cb;
  };
  R.off = function (type, cb) {
    if (pathOf(this) === ROOT) {
      LISTENERS = LISTENERS.filter(function (l) { return (type && type !== 'value') || (cb && l.cb !== cb); });
    }
    return prev.off.apply(this, arguments);
  };
  R.set = function (value, onComplete) {
    var p0 = pathOf(this);
    // v7.3: the screens write this stamp straight after the list, before save() has run — so the list set is noted at once
    if (p0 === META && ((lastSaveAt && Date.now() - lastSaveAt < 15000) || (rootSetAt && Date.now() - rootSetAt < 15000))) { // already written with the list
      if (typeof onComplete === 'function') onComplete(null);
      return Promise.resolve();
    }
    if (p0 !== ROOT || !value || typeof value !== 'object' || !useDelta()) return prev.set.apply(this, arguments);
    rootSetAt = Date.now();
    var self = this, rawArgs = arguments;
    var p = start().then(function () { return save(value, value.updatedBy); }, function (err) {
      console.warn('[drug-delta] start failed; saving the whole record as before', err);
      return prev.set.apply(self, rawArgs);
    });
    if (typeof onComplete === 'function') p.then(function () { onComplete(null); }, function (e) { onComplete(e); });
    return p;
  };

  window.BMH_DRUG_DELTA = {
    stats: function () { return Object.assign({ on: !!READY, lastKey: LASTKEY, copyAt: COPY_AT ? new Date(COPY_AT).toISOString() : null, rows: M ? Object.keys(M.parts).reduce(function (n, k) { return n + (partsCount(M.parts[k]) || 1); }, 0) : 0 }, stats); },
    // for checking: the record as this computer holds it
    record: function () { return M ? toRecord(M) : null; },
    ready: function () { return start(); }
  };
})();
