/* BMH — Generic name suggestions when adding / editing a drug.
 * Typing in a "Generic Name" box lists the generic compositions already in the drug library, so a new trade name with
 * the same composition (Moxfree LP, Amfuse LP, Moxirun LP → Moxifloxacin + Loteprednol) gets the same generic in one click.
 * - Matches every typed word anywhere in the composition, in any order ("lote moxi" finds Moxifloxacin + Loteprednol).
 * - Typing a trade name also works ("amfuse" offers Amfuse LP's generic).
 * - The same composition written differently (order, spacing, "+" / "&" / "and", capitals) is shown once, with the
 *   trade names that use it.
 * Boxes: Quick Add Drug (Settings), Add to Drug Library, Edit Drug, Add Drug / Drop (prescription).
 * Reads the drug library only; writes nothing.
 */
(function () {
  'use strict';
  var IDS = ['new-drug-generic', 'md-add-generic', 'md-edit-generic', 'new-rx-generic'];
  var box = null, cur = null, items = [], active = -1;

  function lib() { try { return Array.isArray(DRUG_LIBRARY) ? DRUG_LIBRARY : []; } catch (e) { return []; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function parts(g) {
    return String(g || '').toLowerCase().replace(/\band\b|&|\bwith\b|,|\//g, '+').split('+')
      .map(function (x) { return x.replace(/\s+/g, ' ').replace(/\s*%/g, '%').trim(); }).filter(Boolean);
  }
  function key(g) { return parts(g).sort().join(' + '); }

  // one entry per composition: the most used spelling, and the trade names using it
  var cache = { n: -1, list: [] };
  function compositions() {
    var L = lib();
    if (cache.n === L.length) return cache.list;
    var map = {};
    L.forEach(function (d) {
      var g = String(d && d.generic || '').trim(); if (!g) return;
      var k = key(g); if (!k) return;
      var e = map[k] || (map[k] = { k: k, spell: {}, trades: [], types: {} });
      e.spell[g] = (e.spell[g] || 0) + 1;
      var t = String(d.trade || d.name || '').trim();
      if (t && e.trades.indexOf(t) === -1) e.trades.push(t);
      if (d.type) e.types[d.type] = 1;
    });
    cache.list = Object.keys(map).map(function (k) {
      var e = map[k];
      e.generic = Object.keys(e.spell).sort(function (a, b) { return e.spell[b] - e.spell[a] || a.length - b.length; })[0];
      e.hay = (k + ' ' + e.trades.join(' ')).toLowerCase();
      return e;
    });
    cache.n = L.length;
    return cache.list;
  }

  function search(q) {
    var words = String(q || '').toLowerCase().split(/[\s+,&]+/).filter(function (w) { return w.length > 0; });
    if (!words.length || String(q).trim().length < 2) return [];
    var out = [];
    compositions().forEach(function (e) {
      if (!words.every(function (w) { return e.hay.indexOf(w) !== -1; })) return;
      var gl = e.k, score = 0;
      words.forEach(function (w) { if (new RegExp('(^|[\\s+])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(gl)) score += 2; else if (gl.indexOf(w) !== -1) score += 1; });
      score += Math.min(e.trades.length, 5) * 0.1;
      out.push({ e: e, s: score });
    });
    out.sort(function (a, b) { return b.s - a.s || a.e.generic.localeCompare(b.e.generic); });
    return out.slice(0, 10).map(function (x) { return x.e; });
  }

  function ensureBox() {
    if (box) return box;
    box = document.createElement('div');
    box.id = 'bmh-generic-suggest';
    box.style.cssText = 'position:fixed;z-index:100000;background:#fff;border:1.5px solid var(--blue,#1a56db);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.18);max-height:300px;overflow:auto;display:none;font-size:12.5px';
    box.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
    document.body.appendChild(box);
    return box;
  }
  function hide() { if (box) box.style.display = 'none'; items = []; active = -1; }
  function place(inp) {
    var r = inp.getBoundingClientRect();
    box.style.left = r.left + 'px'; box.style.width = Math.max(r.width, 300) + 'px';
    var below = window.innerHeight - r.bottom;
    if (below < 200 && r.top > below) { box.style.top = ''; box.style.bottom = (window.innerHeight - r.top + 2) + 'px'; }
    else { box.style.bottom = ''; box.style.top = (r.bottom + 2) + 'px'; }
  }
  function render() {
    if (!items.length) return hide();
    box.innerHTML = '<div style="padding:5px 10px;font-size:10.5px;color:var(--g1,#666);font-weight:700;border-bottom:1px solid var(--g5,#eee)">Generic names already in the library</div>' +
      items.map(function (e, i) {
        var tr = e.trades.slice(0, 4).join(', ') + (e.trades.length > 4 ? ' +' + (e.trades.length - 4) + ' more' : '');
        return '<div data-i="' + i + '" style="padding:7px 10px;cursor:pointer;border-bottom:1px solid var(--g5,#f0f0f0);' + (i === active ? 'background:var(--blue-lt,#e8f0fe)' : '') + '">' +
          '<div style="font-weight:800">' + esc(e.generic) + '</div>' +
          (tr ? '<div style="font-size:10.5px;color:var(--g1,#666)">Used by: ' + esc(tr) + '</div>' : '') + '</div>';
      }).join('');
    [].forEach.call(box.querySelectorAll('[data-i]'), function (el) {
      el.addEventListener('click', function () { pick(Number(el.getAttribute('data-i'))); });
      el.addEventListener('mouseenter', function () { active = Number(el.getAttribute('data-i')); [].forEach.call(box.querySelectorAll('[data-i]'), function (x, j) { x.style.background = j === active ? 'var(--blue-lt,#e8f0fe)' : ''; }); });
    });
    place(cur); box.style.display = 'block';
  }
  function pick(i) {
    var e = items[i]; if (!e || !cur) return;
    cur.value = e.generic;
    cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true }));
    hide();
  }
  function onInput(ev) { cur = ev.target; ensureBox(); items = search(cur.value); active = -1; render(); }
  function onKey(ev) {
    if (!box || box.style.display === 'none' || !items.length) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); active = (active + 1) % items.length; render(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); active = (active - 1 + items.length) % items.length; render(); }
    else if (ev.key === 'Enter' && active >= 0) { ev.preventDefault(); pick(active); }
    else if (ev.key === 'Escape') hide();
  }
  function wire() {
    IDS.forEach(function (id) {
      var el = document.getElementById(id); if (!el || el.__bmhGenSuggest) return;
      el.__bmhGenSuggest = true;
      el.removeAttribute('list'); // the browser's own list only matched exact text; this one replaces it
      el.setAttribute('autocomplete', 'off');
      el.addEventListener('input', onInput);
      el.addEventListener('focus', function (ev) { if (ev.target.value.trim().length >= 2) onInput(ev); });
      el.addEventListener('keydown', onKey);
      el.addEventListener('blur', function () { setTimeout(hide, 150); });
    });
  }
  window.addEventListener('scroll', function () { if (box && box.style.display !== 'none' && cur) place(cur); }, true);
  window.addEventListener('resize', hide);
  window.bmhGenericSuggestSearch = search;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  setTimeout(wire, 2000); setTimeout(wire, 6000);
})();
