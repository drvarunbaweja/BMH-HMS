/* BMH — Queue TV silent sign-in (v191; v9.4: one anonymous user per TV). The queue display board signs in to Firebase anonymously — no login
 * screen, nothing to type, and no password anywhere — so the TVs keep reading the live queue once the database
 * rules are tightened to signed-in sessions only. The display, the slides and the remote selection are all
 * unchanged.
 *
 * Today the database rules are still open, so this changes nothing visible: if the Anonymous provider is not yet
 * switched on in Firebase, the board simply reads as it always has. Before the rules are tightened:
 *   1. Firebase console -> Authentication -> Sign-in method -> enable "Anonymous".
 *   2. In the rules, allow an anonymous session to READ only the queue, nothing else.
 *
 * Off switch (this TV's browser): localStorage.setItem('bmh_tv_signin_off','1') then reload.
 */
(function () {
  'use strict';
  try { if (localStorage.getItem('bmh_tv_signin_off') === '1') return; } catch (e) {}

  function ready() {
    return !!(window.firebase && firebase.apps && firebase.apps.length && firebase.auth);
  }
  // v9.4 (2 Dec): wait until the browser has restored this TV's saved sign-in before deciding. Before, the check
  // ran a split second too early (the saved sign-in is restored a moment after the page loads), so every page load
  // or reload created another anonymous user in Firebase. Now each TV keeps one anonymous user for good.
  var started = false;
  function signIn() {
    try {
      if (started) return true;
      var a = firebase.auth();
      started = true;
      try { a.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch (e) {}
      var decided = false, unsub = null;
      unsub = a.onAuthStateChanged(function (u) {
        if (decided) return;
        decided = true;
        try { if (unsub) unsub(); } catch (e) {}
        if (!u) a.signInAnonymously().catch(function () {}); // only when this TV really has no saved sign-in
      });
      return true;
    } catch (e) { return false; }
  }

  // The board initialises Firebase itself near the end of the page; wait quietly until it's ready, then sign in.
  if (ready() && signIn()) return;
  var tries = 0;
  var t = setInterval(function () {
    tries++;
    if ((ready() && signIn()) || tries > 40) clearInterval(t); // give up after ~10s
  }, 250);
})();
