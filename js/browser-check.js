/* BMH — No HMS login in Firefox on computers (v8.8, Dr Varun 2 Dec: "can we disable login on firefox?").
 * Firefox on the hospital computers does not keep the HMS's saved copies (patients, drugs, consent forms…), so
 * every visit downloads them all again (e.g. Dr Namrata's computer ~40–80 MB a day).
 * On Firefox on a computer (Windows / Mac / Linux), this page shows a notice asking to use Google Chrome; the
 * login does not start and a saved session is not restored, so nothing is loaded or downloaded.
 * Not affected: phones and tablets (any browser — attendance keeps working), Chrome, Edge, Safari, the queue TVs.
 * Emergency override on one computer (from the browser console): localStorage.setItem('bmh_firefox_ok','1'), reload.
 */
(function () {
  'use strict';
  var ua = String((navigator && navigator.userAgent) || '');
  var desktopFirefox = /Firefox\//.test(ua) && !/Android|Mobile|Tablet|iPhone|iPad|FxiOS/i.test(ua);
  try { if (localStorage.getItem('bmh_firefox_ok') === '1') desktopFirefox = false; } catch (e) {}
  window.BMH_BROWSER_BLOCKED = desktopFirefox;
  if (!desktopFirefox) return;

  // no saved session: nothing starts loading
  try { sessionStorage.removeItem('bmh_active_session'); } catch (e) {}

  // the login does nothing (also catches Enter in the password box)
  function block(e) {
    var box = document.getElementById('bmh-browser-block');
    if (box && box.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }
  ['keydown', 'keypress', 'submit', 'click', 'mousedown', 'touchstart'].forEach(function (t) { window.addEventListener(t, block, true); });
  function noLogin() {
    ['loginUser', 'activateUserSession'].forEach(function (n) {
      var f = window[n];
      if (typeof f === 'function' && !f.__bmhBlocked) { var w = function () { show(); return false; }; w.__bmhBlocked = true; window[n] = w; }
    });
  }

  function show() {
    if (document.getElementById('bmh-browser-block') || !document.body) return;
    var d = document.createElement('div');
    d.id = 'bmh-browser-block';
    d.setAttribute('style', 'position:fixed;inset:0;z-index:2147483647;background:#0f2a44;color:#fff;display:flex;align-items:center;justify-content:center;font-family:system-ui,Segoe UI,Arial,sans-serif;padding:24px;text-align:center');
    var url = 'https://hms.bawejahospital.com';
    d.innerHTML = '<div style="max-width:560px">'
      + '<div style="font-size:54px;line-height:1">🌐</div>'
      + '<h1 style="font-size:26px;margin:16px 0 10px">Please use Google Chrome for the HMS</h1>'
      + '<p style="font-size:17px;line-height:1.5;margin:0 0 18px">The HMS no longer opens in Firefox on hospital computers, because Firefox does not keep the HMS\'s saved data and downloads everything again on every visit.</p>'
      + '<p style="font-size:17px;line-height:1.5;margin:0 0 6px">Open <b>Google Chrome</b> and go to:</p>'
      + '<p style="font-size:22px;margin:0 0 18px"><b>' + url.replace('https://', '') + '</b></p>'
      + '<button type="button" id="bmh-browser-copy" style="font-size:16px;padding:10px 18px;border-radius:8px;border:0;background:#fff;color:#0f2a44;cursor:pointer">Copy the address</button>'
      + '<p style="font-size:14px;opacity:.8;margin:18px 0 0">Phones are not affected. If Chrome is not installed on this computer, please tell Dr Varun.</p>'
      + '</div>';
    document.body.appendChild(d);
    var b = document.getElementById('bmh-browser-copy');
    if (b) b.addEventListener('click', function () {
      try { navigator.clipboard.writeText(url).then(function () { b.textContent = 'Copied ✓'; }); } catch (e) { b.textContent = url; }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { noLogin(); show(); });
  else { noLogin(); show(); }
  window.addEventListener('load', function () { noLogin(); show(); });
  setTimeout(noLogin, 3000); setTimeout(noLogin, 8000);
})();
