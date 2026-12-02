/* BMH — Login order: Firebase sign-in first, then this login's own settings (v8.9, Dr Varun 2 Dec).
 * Before: the login page downloaded every login's saved settings (with passwords) from the database before anyone
 * typed anything, checked the typed password on the computer, and only then signed in to Firebase in the background.
 * That is why the database rules cannot be tightened yet: with sign-in required, nobody could log in.
 * Now:
 *  1. the login page no longer downloads the saved logins (only a page reloaded by someone already logged in does);
 *  2. on "Sign in", the typed username + password go to Firebase first — Google's server checks the password;
 *  3. if accepted, only this login's own saved settings (userSettings/<login>) are read, then the usual HMS login runs
 *     exactly as before (same checks, the drvarun / drvarun@ lock, same screens);
 *  4. if Firebase does not accept it (no Firebase account yet, password out of step, no internet), the old login runs
 *     as before — for the first week only — and the login is noted in security/loginFallback so it can be fixed
 *     before the rules are tightened.
 * Off switch (this browser): localStorage.setItem('bmh_login_order_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_login_order_off') === '1') return; } catch (e) {}
  if (window.BMH_BROWSER_BLOCKED) return;
  var DOMAIN = 'hms-login.bawejahospital.com';
  var stats = window.BMH_LOGIN_ORDER = { firebaseFirst: 0, fallback: 0, last: null, preloadSkipped: 0 };

  function low(s) { return String(s || '').trim().toLowerCase(); }
  function keyOf(u) { return low(u).replace(/[^a-z0-9]/g, function (c) { return '-' + c.charCodeAt(0).toString(16) + '-'; }); }
  function emailOf(u) { return keyOf(u) + '@' + DOMAIN; }
  function fbPw(p) { p = String(p || ''); if (!p) return ''; return p.length >= 6 ? p : 'bmh~' + p + '~hms'; }
  function auth() { try { return (window.firebase && typeof firebase.auth === 'function') ? firebase.auth() : null; } catch (e) { return null; } }
  function cur() { try { return CURRENT_USER || window.CURRENT_USER || null; } catch (e) { return window.CURRENT_USER || null; } }
  function udb() { try { return USER_DB; } catch (e) { return window.USER_DB; } }
  function settingsKey(u) { try { return typeof sanitizeFirebaseKey === 'function' ? sanitizeFirebaseKey(u) : String(u).replace(/[.#$\[\]]/g, '_'); } catch (e) { return String(u).replace(/[.#$\[\]]/g, '_'); } }
  function candidates(raw) {
    var list = [];
    try { list = typeof getLoginUserCandidates === 'function' ? getLoginUserCandidates(raw) : [low(raw)]; } catch (e) { list = [low(raw)]; }
    var seen = {}, out = [];
    list.forEach(function (c) { c = low(c); if (c && !seen[c]) { seen[c] = 1; out.push(c); } });
    return out.slice(0, 4);
  }
  function withTimeout(p, ms) { return new Promise(function (res, rej) { var t = setTimeout(function () { rej({ code: 'timeout' }); }, ms); p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); }); }); }
  function deviceId() { try { var k = 'bmh_device_id'; var d = localStorage.getItem(k); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); localStorage.setItem(k, d); } return d; } catch (e) { return 'd-unknown'; } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function deviceLabel() { var ua = navigator.userAgent || ''; var os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) && !/iPhone|iPad/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : 'Other'; var br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other'; return os + ' ' + br; }

  // 1. no saved-logins download on the login page
  function wrapPreload() {
    var f = window.preloadUserSettings;
    if (typeof f !== 'function' || f.__loginOrder) return;
    var w = function () {
      var u = cur();
      if (!(u && (u.name || u.username))) { stats.preloadSkipped++; return; } // nobody logged in: nothing to read yet
      return f.apply(this, arguments);
    };
    w.__loginOrder = true; window.preloadUserSettings = w;
  }

  // 2.–4. Firebase first, then the usual login
  var busy = false;
  function firebaseFirst(raw, pass) {
    var a = auth();
    if (!a) return Promise.reject({ code: 'no-sdk' });
    var list = candidates(raw), i = 0, lastCode = '';
    var pre = (a.currentUser && list.map(emailOf).indexOf(low(a.currentUser.email)) < 0) ? a.signOut().catch(function () {}) : Promise.resolve();
    function next() {
      if (i >= list.length) return Promise.reject({ code: lastCode || 'auth/invalid-credential' });
      var u = list[i++];
      if (a.currentUser && low(a.currentUser.email) === emailOf(u)) {
        // already signed in as this login on this browser: the password is still checked by the usual login below
        return Promise.resolve(u);
      }
      return withTimeout(a.signInWithEmailAndPassword(emailOf(u), fbPw(pass)), 8000).then(function () { return u; }, function (e) {
        lastCode = (e && e.code) || 'error';
        if (lastCode === 'timeout' || lastCode === 'auth/network-request-failed' || lastCode === 'auth/too-many-requests') return Promise.reject(e);
        return next();
      });
    }
    return pre.then(next);
  }
  function readOwnSettings(u) {
    if (!window.FBDB) return Promise.resolve();
    return withTimeout(window.FBDB.ref('userSettings/' + settingsKey(u)).once('value'), 8000).then(function (s) {
      var v = s.val(); var db = udb();
      if (v && db) {
        db[u] = Object.assign({}, db[u] || {}, v);
        try { if (typeof applyLoginCompatibilityDefaults === 'function') applyLoginCompatibilityDefaults(u); } catch (e) {}
      }
    }, function () {});
  }
  function noteFallback(raw, reason) {
    // only once the HMS login has actually gone through
    var t0 = Date.now();
    (function check() {
      var u = cur();
      if (u && (u.name || u.username)) {
        stats.fallback++;
        try {
          window.FBDB.ref('security/loginFallback/' + today() + '/' + deviceId() + '_' + keyOf(u.username)).set({
            login: String(u.username), typed: String(raw).slice(0, 60), reason: String(reason || ''), device: deviceLabel(), at: new Date().toISOString(), ver: 'v8.9'
          }).catch(function () {});
        } catch (e) {}
        return;
      }
      if (Date.now() - t0 < 20000) setTimeout(check, 500);
    })();
  }
  function wrapLogin() {
    var f = window.loginUser;
    if (typeof f !== 'function' || f.__loginOrder) return;
    var w = function () {
      var self = this, args = arguments;
      var uEl = document.getElementById('lg-email') || document.getElementById('lg-user');
      var pEl = document.getElementById('lg-pass');
      var raw = uEl ? String(uEl.value || '').trim() : '', pass = pEl ? String(pEl.value || '') : '';
      if (!raw || !pass || busy) return f.apply(self, args); // empty boxes: the usual message
      busy = true;
      firebaseFirst(raw, pass).then(function (u) {
        stats.firebaseFirst++; stats.last = { login: u, ok: true };
        return readOwnSettings(u).then(function () { busy = false; return f.apply(self, args); });
      }, function (e) {
        var code = (e && e.code) || 'error';
        stats.last = { login: raw, ok: false, code: code };
        busy = false;
        noteFallback(raw, code);
        return f.apply(self, args); // the old login, as before (first week only)
      });
    };
    w.__loginOrder = true; window.loginUser = w;
  }
  function wrapAll() { wrapPreload(); wrapLogin(); }
  wrapAll();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrapAll); else setTimeout(wrapAll, 0);
})();
