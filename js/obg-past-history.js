/* BMH — OBG → Assessment → Past History templates (v9.5, Dr Varun 3 Dec 2026).
 * The Past History box (#obg-past-history, under Chief Complaint) is saved with the visit (visit.pastHistory) and
 * printed on the prescription under the chief complaints.
 * Templates, shared by all OBG doctors, are kept at settings/obgPastHistoryTemplates/<id> = { name, text, by, at }:
 *   - while typing (or on "📋 Templates") a list pops up under the box, like the medicine search in prescriptions;
 *     clicking a template adds its text as a new line
 *   - ✏️ / 🗑 on each template edits or deletes it (delete asks first)
 *   - "💾 Save as template" keeps what is typed (or the selected part) for future patients
 *   - "+ Add template" makes a new one without typing it in the box first
 */
(function () {
  'use strict';
  var PATH = 'settings/obgPastHistoryTemplates', LS = 'bmh_obg_ph_tpl_v1';
  var tpls = {};
  try { tpls = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { tpls = {}; }
  var box = null, active = -1, items = [];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ta() { return document.getElementById('obg-past-history'); }
  function db() { return window.FBDB || null; }
  function who() { try { return (CURRENT_USER && (CURRENT_USER.name || CURRENT_USER.username)) || ''; } catch (e) { return ''; } }
  function toast(m, t) { try { showToast(m, t || 's'); } catch (e) {} }
  function list() { return Object.keys(tpls).map(function (k) { return Object.assign({ id: k }, tpls[k]); }).filter(function (t) { return t && t.text; }).sort(function (a, b) { return String(a.name || a.text).localeCompare(String(b.name || b.text)); }); }
  function cache() { try { localStorage.setItem(LS, JSON.stringify(tpls)); } catch (e) {} }

  function listen() {
    if (!db()) return setTimeout(listen, 1500);
    try { db().ref(PATH).on('value', function (s) { tpls = s.val() || {}; cache(); if (box && box.style.display !== 'none') render(); }, function () {}); } catch (e) {}
  }

  // the words being typed now: the last line of the box
  function query() {
    var el = ta(); if (!el) return '';
    var before = String(el.value || '').slice(0, el.selectionStart == null ? undefined : el.selectionStart);
    return before.split(/\n/).pop().trim().toLowerCase();
  }
  function match(q) {
    var words = q.split(/\s+/).filter(Boolean);
    return list().filter(function (t) { var hay = (String(t.name || '') + ' ' + String(t.text || '')).toLowerCase(); return words.every(function (w) { return hay.indexOf(w) >= 0; }); }).slice(0, 30);
  }
  function ensureBox() {
    if (box) return box;
    box = document.createElement('div');
    box.id = 'bmh-obg-ph-pop';
    box.style.cssText = 'position:fixed;z-index:100000;background:#fff;border:1.5px solid var(--blue,#1a56db);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.18);max-height:300px;overflow:auto;display:none;font-size:12.5px';
    box.addEventListener('mousedown', function (e) { e.preventDefault(); });
    document.body.appendChild(box);
    return box;
  }
  function hide() { if (box) box.style.display = 'none'; active = -1; }
  function place() {
    var el = ta(); if (!el || !box) return;
    var r = el.getBoundingClientRect();
    box.style.left = r.left + 'px'; box.style.width = Math.max(r.width, 320) + 'px';
    var below = window.innerHeight - r.bottom;
    if (below < 220 && r.top > below) { box.style.top = ''; box.style.bottom = (window.innerHeight - r.top + 2) + 'px'; }
    else { box.style.bottom = ''; box.style.top = (r.bottom + 2) + 'px'; }
  }
  function render(showAll) {
    ensureBox();
    lastAll = !!showAll;
    var q = showAll ? '' : query();
    items = match(q);
    var head = '<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 10px;border-bottom:1px solid #eee;font-size:10.5px;font-weight:800;color:#666">'
      + '<span>Past history templates' + (q ? ' matching "' + esc(q) + '"' : '') + '</span>'
      + '<button type="button" data-add="1" style="border:1px solid #cbd5e1;background:#fff;border-radius:6px;font-size:10.5px;font-weight:800;padding:2px 7px;cursor:pointer">+ Add template</button></div>';
    var rows = items.length ? items.map(function (t, i) {
      return '<div data-i="' + i + '" style="display:flex;gap:6px;align-items:flex-start;padding:7px 10px;border-bottom:1px solid #f0f0f0;cursor:pointer;' + (i === active ? 'background:#e8f0fe' : '') + '">'
        + '<div style="flex:1;min-width:0"><div style="font-weight:800">' + esc(t.name || t.text.split('\n')[0]) + '</div>'
        + (t.name && t.name !== t.text ? '<div style="font-size:11px;color:#555;white-space:pre-wrap">' + esc(t.text.length > 160 ? t.text.slice(0, 160) + '…' : t.text) + '</div>' : '') + '</div>'
        + '<button type="button" data-edit="' + esc(t.id) + '" title="Edit template" style="border:none;background:none;cursor:pointer;font-size:13px">✏️</button>'
        + '<button type="button" data-del="' + esc(t.id) + '" title="Delete template" style="border:none;background:none;cursor:pointer;font-size:13px">🗑</button></div>';
    }).join('') : '<div style="padding:10px;color:#777;font-size:12px">' + (list().length ? 'No template matches — keep typing, then 💾 Save as template.' : 'No templates yet — use + Add template, or type and 💾 Save as template.') + '</div>';
    box.innerHTML = head + rows;
    [].forEach.call(box.querySelectorAll('[data-i]'), function (el) {
      el.addEventListener('click', function (e) { if (e.target.closest('[data-edit],[data-del]')) return; pick(Number(el.getAttribute('data-i'))); });
    });
    [].forEach.call(box.querySelectorAll('[data-edit]'), function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); hide(); edit(b.getAttribute('data-edit')); }); });
    [].forEach.call(box.querySelectorAll('[data-del]'), function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); del(b.getAttribute('data-del')); }); });
    var add = box.querySelector('[data-add]'); if (add) add.addEventListener('click', function () { hide(); edit(''); });
    place(); box.style.display = 'block';
  }
  // a template goes in on its own line (replacing the words just typed to find it)
  var lastAll = false;
  function pick(i) {
    var t = items[i], el = ta(); if (!t || !el) return;
    var v = String(el.value || '');
    if (lastAll) {
      // opened with 📋 Templates: add the template on a new line at the end
      v = v.replace(/\s+$/, ''); v = v ? v + '\n' + t.text : t.text;
    } else {
      // found by typing: the typed words are replaced by the template
      var pos = el.selectionStart == null ? v.length : el.selectionStart;
      var start = v.lastIndexOf('\n', pos - 1) + 1, end = v.indexOf('\n', pos); if (end < 0) end = v.length;
      v = v.slice(0, start) + t.text + v.slice(end);
    }
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    hide(); el.focus();
  }
  function del(id) {
    var t = tpls[id]; if (!t) return;
    if (!window.confirm('Delete the past history template "' + (t.name || String(t.text).slice(0, 40)) + '"?\n\nIt is removed for all doctors.')) return;
    delete tpls[id]; cache();
    try { if (db()) db().ref(PATH + '/' + id).remove().catch(function () {}); } catch (e) {}
    toast('Template deleted');
    if (box && box.style.display !== 'none') render();
  }

  // add / edit box
  function closeEd() { var o = document.getElementById('bmh-obg-ph-ed'); if (o) o.remove(); }
  function edit(id, prefill) {
    closeEd();
    var t = id ? tpls[id] : null;
    var text = t ? t.text : (prefill || ''), name = t ? (t.name || '') : (prefill ? String(prefill).split('\n')[0].slice(0, 50) : '');
    var ov = document.createElement('div'); ov.id = 'bmh-obg-ph-ed';
    ov.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,.35);display:flex;align-items:flex-start;justify-content:center;padding-top:10vh';
    var lab = 'display:block;font-size:10.5px;font-weight:800;color:#444;margin:10px 0 4px;text-transform:uppercase;letter-spacing:.3px';
    var inp = 'width:100%;box-sizing:border-box;padding:7px 9px;border:1.5px solid #cbd5e1;border-radius:7px;font-size:13px;font-family:inherit';
    ov.innerHTML = '<div style="background:#fff;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:16px 18px;width:min(480px,94vw)">'
      + '<div style="font-size:15px;font-weight:900;color:#1A3C6E">' + (t ? '✏️ Edit past history template' : '+ New past history template') + '</div>'
      + '<label style="' + lab + '">Short name (shown in the list)</label><input id="bmh-obg-ph-name" style="' + inp + '" value="' + esc(name) + '" placeholder="e.g. Previous LSCS">'
      + '<label style="' + lab + '">Text that goes in Past History</label><textarea id="bmh-obg-ph-text" rows="4" style="' + inp + ';min-height:90px" placeholder="e.g. Previous LSCS 2019 for fetal distress; no other surgery">' + esc(text) + '</textarea>'
      + '<div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn btn-gray btn-sm" id="bmh-obg-ph-cancel">Cancel</button><button type="button" class="btn btn-gold btn-sm" id="bmh-obg-ph-save">Save template</button></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeEd(); });
    document.getElementById('bmh-obg-ph-cancel').onclick = closeEd;
    document.getElementById('bmh-obg-ph-save').onclick = function () {
      var tx = String(document.getElementById('bmh-obg-ph-text').value || '').replace(/\s+$/g, '').trim();
      var nm = String(document.getElementById('bmh-obg-ph-name').value || '').replace(/\s+/g, ' ').trim() || tx.split('\n')[0].slice(0, 50);
      if (!tx) { toast('Type the template text first', 'w'); return; }
      var dup = list().filter(function (x) { return x.id !== id && x.text.toLowerCase() === tx.toLowerCase(); })[0];
      if (dup) { toast('That template is already saved as "' + (dup.name || '') + '"', 'w'); return; }
      var key = id || ('ph_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      var rec = { name: nm, text: tx, by: (t && t.by) || who(), at: (t && t.at) || new Date().toISOString() };
      if (t) { rec.editedBy = who(); rec.editedAt = new Date().toISOString(); }
      tpls[key] = rec; cache();
      try { if (db()) db().ref(PATH + '/' + key).set(rec).catch(function () { toast('Could not save — please try again', 'e'); }); } catch (e) {}
      toast(t ? 'Template updated ✓' : 'Template saved for all OBG doctors ✓');
      closeEd();
    };
    setTimeout(function () { var f = document.getElementById(text ? 'bmh-obg-ph-name' : 'bmh-obg-ph-text'); if (f) f.focus(); }, 30);
  }

  window.bmhObgPhOpenList = function () { var el = ta(); if (!el) return; el.focus(); render(true); };
  window.bmhObgPhEdit = function (id) { hide(); edit(id || ''); };
  window.bmhObgPhSaveCurrent = function () {
    var el = ta(); if (!el) return;
    var v = String(el.value || ''), sel = el.selectionStart != null && el.selectionEnd > el.selectionStart ? v.slice(el.selectionStart, el.selectionEnd) : '';
    var text = (sel || v).trim();
    if (!text) { toast('Type the past history first, then save it as a template', 'w'); return; }
    hide(); edit('', text);
  };

  function wire() {
    var el = ta(); if (!el || el.__bmhPh) return;
    el.__bmhPh = true;
    el.addEventListener('input', function () { if (query().length >= 1) render(false); else hide(); });
    el.addEventListener('focus', function () { if (query().length >= 1) render(false); });
    el.addEventListener('blur', function () { setTimeout(hide, 150); });
    el.addEventListener('keydown', function (e) {
      if (!box || box.style.display === 'none' || !items.length) { if (e.key === 'Escape') hide(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; render(lastAll); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; render(lastAll); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') hide();
    });
  }
  window.addEventListener('scroll', function () { if (box && box.style.display !== 'none') place(); }, true);
  window.addEventListener('resize', hide);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { wire(); listen(); }); else { wire(); listen(); }
  setTimeout(wire, 2000); setTimeout(wire, 6000);
})();
