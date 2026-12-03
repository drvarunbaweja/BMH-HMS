/* BMH — Keep the HMS's saved copies on this computer (v9.7, Dr Varun 3 Dec).
 * Each computer keeps copies of the patient list (~108 MB), consent forms, drugs, appointments… so it downloads
 * them only once. Chrome may delete a site's saved data without warning when the disk is getting full, unless the
 * site has asked to keep it. Dr Pooja's computer lost its patient list copy on 30 Nov and 3 Dec and downloaded the
 * full list twice each day (213 / 217 MB).
 * Now, after sign-in, the HMS asks the browser to keep its data ("persistent storage"). Chrome decides by itself
 * (it usually agrees for a site that is used every day or bookmarked); nothing is shown to staff.
 * Once a day per computer it also notes, in security/storage/<day>/<device>: whether the browser agreed, the space
 * the HMS uses and has left, and whether the patient list had to be downloaded in full — so a computer that keeps
 * losing its copies can be found and fixed (e.g. a nearly full disk).
 * Off switch (this browser): localStorage.setItem('bmh_storage_keep_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_storage_keep_off') === '1') return; } catch (e) {}
  if (window.BMH_BROWSER_BLOCKED) return;
  var stats = window.BMH_STORAGE_KEEP = { asked: false, persisted: null, quotaMB: null, usageMB: null };

  function signedIn() { try { var u = window.CURRENT_USER; return !!(u && (u.name || u.username)); } catch (e) { return false; } }
  function deviceId() { try { var d = localStorage.getItem('bmh_device_id'); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem('bmh_device_id', d); } return d; } catch (e) { return 'd-unknown'; } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function mb(n) { return Math.round((Number(n) || 0) / 1048576); }
  function deviceLabel() { var ua = navigator.userAgent || ''; var os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Mac OS X/.test(ua) ? 'Mac' : 'Other'; var br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other'; return os + ' ' + br; }

  function ask() {
    var st = navigator.storage;
    if (!st || typeof st.persisted !== 'function') return Promise.resolve(null);
    stats.asked = true;
    return st.persisted().then(function (p) {
      if (p) return true;
      return typeof st.persist === 'function' ? st.persist() : false;
    }).then(function (p) { stats.persisted = !!p; return !!p; }, function () { return null; });
  }
  function estimate() {
    var st = navigator.storage;
    if (!st || typeof st.estimate !== 'function') return Promise.resolve(null);
    return st.estimate().then(function (e) { stats.quotaMB = mb(e.quota); stats.usageMB = mb(e.usage); return e; }, function () { return null; });
  }
  var noted = false;
  function note() {
    if (noted || !window.FBDB) return;
    var key = 'bmh_storage_noted';
    try { if (localStorage.getItem(key) === today()) { noted = true; return; } } catch (e) {}
    noted = true;
    var ps = null; try { ps = window.bmhPatientSync && window.bmhPatientSync.stats ? window.bmhPatientSync.stats() : null; } catch (e) {}
    var u = ''; try { u = String((window.CURRENT_USER || {}).username || ''); } catch (e) {}
    try {
      window.FBDB.ref('security/storage/' + today() + '/' + deviceId()).set({
        login: u, device: deviceLabel(), host: location.host,
        persisted: stats.persisted, usageMB: stats.usageMB, quotaMB: stats.quotaMB,
        patientFull: ps ? ps.full : null, patientDelta: ps ? ps.delta : null,
        at: new Date().toISOString(), ver: 'v9.7'
      }).then(function () { try { localStorage.setItem(key, today()); } catch (e) {} }, function () {});
    } catch (e) {}
  }
  var tries = 0;
  (function wait() {
    if (signedIn()) {
      ask().then(estimate).then(function () { setTimeout(note, 120000); }); // note after the first sync has run
      return;
    }
    if (++tries < 600) setTimeout(wait, 2000);
  })();
})();
