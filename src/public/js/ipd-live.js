/* BMH — IPD patients: one live connection instead of re-reading the whole list (v8.7, Dr Varun 2 Dec).
 * The IPD screens, the doctor queue and the IPD reminders read the whole active-IPD list
 * (ref('activeIpdPatients').once('value')) at login and again every minute or so. On 2 Dec the list was 70 KB
 * (7 patients) but computers downloaded 10–17 MB of it each (82 MB in all).
 * Now: the first time a signed-in computer reads the list, this file keeps one live connection open to it. Firebase
 * then sends only what changes, and every later read is answered from the computer's memory (tested with the HMS's
 * Firebase version: 0.2–0.9 ms instead of a 133 ms server round trip). The data is the server's own live copy —
 * nothing is stored on the computer and nothing can fall out of step.
 * Not on attendance-only or lab logins (they don't read IPD). Writes are unchanged.
 * Off switch (this browser): localStorage.setItem('bmh_ipd_live_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_ipd_live_off') === '1') return; } catch (e) {}
  if (!window.firebase || !firebase.database) return;
  var R = firebase.database.Reference.prototype;
  var prevOnce = R.once, prevOn = firebase.database.Query.prototype.on;
  var ROOTS = { activeIpdPatients: true };
  var LIVE = {};
  var stats = window.BMH_IPD_LIVE = { started: 0, reads: 0, dropped: 0 };

  function pathOf(ref) { try { return decodeURIComponent(new URL(ref.toString()).pathname).replace(/^\/+|\/+$/g, ''); } catch (e) { return ''; } }
  function signedIn() {
    var k = 'full';
    try { k = typeof window.bmhLoginKind === 'function' ? window.bmhLoginKind() : 'full'; } catch (e) {}
    return k === 'full';
  }
  function keepLive(ref, root) {
    if (LIVE[root] || !signedIn()) return;
    LIVE[root] = true; stats.started++;
    try {
      prevOn.call((window.FBDB || firebase.database()).ref(root), 'value', function () {}, function (err) {
        // e.g. not allowed to read: fall back to plain reads, try again later
        LIVE[root] = false; stats.dropped++;
        console.warn('[ipd-live] live connection stopped', err && err.code);
      });
    } catch (e) { LIVE[root] = false; }
  }
  R.once = function (evt) {
    if (evt === 'value') {
      var path = pathOf(this);
      var isDefault = !this.queryIdentifier || this.queryIdentifier() === 'default';
      if (ROOTS[path] && isDefault) { stats.reads++; keepLive(this, path); }
    }
    return prevOnce.apply(this, arguments);
  };
})();
