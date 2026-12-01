/* BMH — Lab logins load only what the lab uses (v5.9, Dr Varun 30 Nov).
 * The lab sees 5–10 patients a day: it opens the patient, writes the lab results and sends them back to the
 * department. On 30 Nov lab_rpr still downloaded 372 MB, mostly things the lab never shows:
 *   • the reception recent-patients helper (306 MB) — for registration at reception; skipped in qr-decoder.js
 *   • appointments (16 MB) — not loaded on lab logins
 *   • the uploaded consent-form library (31 MB) — not downloaded on lab logins
 *   • v7.4: the consent-form library also waits for a sign-in, and attendance-only logins never load it.
 *   • v6.0 (Dr Varun: "lab doesn't do any billing"): the billing record (financials, 11.5 MB), payment requests
 *     (2 MB) and today's transactions — not loaded on lab logins. With the billing record never loaded, the lab
 *     computer also never saves billing (the save waits for the shared record to arrive first).
 * Unchanged for the lab: lab orders, today's queue, patient details and past visits (the saved patient list every
 * computer keeps), add-patient search by BMSH ID / phone, writing results and sending them to the department.
 * A "lab login" = not an admin, not all-centre, and role Lab or the Lab module only. Every other login is unchanged.
 * Off switch (this browser): localStorage.setItem('bmh_lab_lite_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_lab_lite_off') === '1') return; } catch (e) {}

  function user() { try { return CURRENT_USER; } catch (e) { return window.CURRENT_USER; } }
  function kind() { try { return typeof window.bmhLoginKind === 'function' ? window.bmhLoginKind() : 'full'; } catch (e) { return 'full'; } }
  function isLabOnly(u) {
    if (u === undefined) u = user();
    if (!u || !(u.name || u.username) || u.isAdmin || u.canSeeAllCentres) return false;
    var mods = (u.access && Array.isArray(u.access.modules)) ? u.access.modules.map(function (m) { return String(m || '').toLowerCase(); }).filter(Boolean) : [];
    if (mods.length) return mods.every(function (m) { return m === 'lab'; });
    return String(u.role || '').trim().toLowerCase() === 'lab';
  }
  window.bmhIsLabOnlyLogin = isLabOnly;
  var stats = window.BMH_LAB_LITE = { skippedAppointments: 0, skippedConsents: 0, skippedBilling: 0 };
  // billing loaders: on lab logins they do nothing
  var BILLING = ['loadBmhFinancials', 'startBmhFinancialsFirebaseSync', 'listenPayRequests', 'loadTodayTransactions'];

  function wrap() {
    var la = window.listenAppointments;
    if (typeof la === 'function' && !la.__labLite) {
      var w1 = function () { if (isLabOnly()) { stats.skippedAppointments++; return; } return la.apply(this, arguments); };
      w1.__labLite = true; window.listenAppointments = w1;
    }
    var lc = window.loadUploadedConsentsCache;
    if (typeof lc === 'function' && !lc.__labLite) {
      // v7.4: the consent-form library (15.6 MB) only after someone has signed in, and never on lab or
      // attendance-only logins (1 Dec: attendance phones downloaded it 2–3 times a day, before sign-in)
      var waiting = [], waitT = null;
      var giveSaved = function (cb) { if (typeof cb === 'function') { try { cb(window.BMH_UPLOADED_CONSENTS || []); } catch (e) {} } };
      var noConsents = function () { var k = kind(); return isLabOnly() || k === 'attendance'; };
      var w2 = function (cb) {
        var self = this, k = kind();
        if (noConsents()) { stats.skippedConsents++; giveSaved(cb); return; }
        if (k === 'none') { // not signed in yet: load once someone signs in
          stats.consentsWaiting = (stats.consentsWaiting || 0) + 1;
          waiting.push(cb);
          if (!waitT) waitT = setInterval(function () {
            if (kind() === 'none') return;
            clearInterval(waitT); waitT = null;
            var cbs = waiting.splice(0);
            if (noConsents()) { stats.skippedConsents++; cbs.forEach(giveSaved); return; }
            lc.call(self, function (list) { cbs.forEach(function (f) { if (typeof f === 'function') { try { f(list); } catch (e) {} } }); });
          }, 1500);
          return;
        }
        return lc.apply(this, arguments);
      };
      w2.__labLite = true; window.loadUploadedConsentsCache = w2;
    }
    BILLING.forEach(function (name) {
      var f = window[name];
      if (typeof f !== 'function' || f.__labLite) return;
      var w = function () { if (isLabOnly()) { stats.skippedBilling++; return; } return f.apply(this, arguments); };
      w.__labLite = true; window[name] = w;
    });
  }
  wrap();
  // recent-data.js (loaded before this file) replaces listenAppointments; wrap again once everything has loaded
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrap); else setTimeout(wrap, 0);
})();
