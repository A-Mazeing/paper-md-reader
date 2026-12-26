'use strict';
// Grundlagen: Hilfsfunktionen, Passwortsperre, Ordnerzugriff, PDF-Index, Seitenleiste

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const PDFJS_WEB = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/web/';

// --- Passwortsperre ---
// shortcut: reine Client-Sperre, der Code ist öffentlich; schützt keine Daten (die liegen nur lokal).
const PW_HASH = 'e52afdfd336acd47242333f844801ae71ca911bc99c68dfef6e8e59504d99d9b';
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const gate = document.getElementById('gate');
if (localStorage.pw === PW_HASH) gate.remove();
gate.querySelector('form')?.addEventListener('submit', async e => {
  e.preventDefault();
  if (await sha(document.getElementById('pw').value) === PW_HASH) { localStorage.pw = PW_HASH; gate.remove(); }
  else document.getElementById('pwerr').textContent = 'Falsches Passwort';
});

// --- Kleiner IndexedDB-Speicher für den Ordner-Zugriff ---
const kv = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open('paperreader', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onerror = () => rej(r.error);
  r.onsuccess = () => {
    const tx = r.result.transaction('kv', mode), q = fn(tx.objectStore('kv'));
    tx.oncomplete = () => res(q.result); tx.onerror = () => rej(tx.error);
  };
});

let files = [], summary = '', filter = 'all';  // files: {path, name, type, handle, meta?}
const urls = new Map();  // path -> blob URL
const $ = id => document.getElementById(id);
const icon = n => `<svg><use href="#i-${n}"/></svg>`;
let toastTimer;
function toast(html, sticky) {
  const t = $('toast'); t.innerHTML = html; t.classList.add('on');
  clearTimeout(toastTimer); if (!sticky) toastTimer = setTimeout(() => t.classList.remove('on'), 7000);
}
let pdfjsP;
const getPdfjs = () => pdfjsP ??= import(PDFJS + 'pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs'; return m; });
const PDF_LINK = /\]\(([^)\s]+?\.pdf)(?:#page=(\d+))?\)/gi;
const pageOf = href => +(href.split('#')[1] || '').match(/page=(\d+)/)?.[1] || null;

// Für jedes PDF: welche Notizen darauf verlinken (mit Seite)
function buildRefs() {
  for (const f of files) if (f.type === 'pdf') f.refs = [];
  for (const m of files) if (m.type === 'md') {
    m.cites = 0;
    for (const [, href, page] of m.text.matchAll(PDF_LINK)) {
      const p = resolve(m.path, href);
      if (p?.type === 'pdf') { p.refs.push({ from: m.path, page: +page || null }); m.cites++; }
    }
  }
}
const noteCount = f => new Set(f.refs?.map(r => r.from)).size;

// --- Ordner laden ---
async function walk(dir, prefix, out) {
  for await (const [name, h] of dir.entries()) {
    if (name.startsWith('.')) continue;
    if (h.kind === 'directory') await walk(h, prefix + name + '/', out);
    else if (/\.(md|pdf)$/i.test(name)) out.push({ path: prefix + name, name, type: name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'md', handle: h });
  }
}
// Zwei Ordner-Plätze: 0 = links, 1 = rechts. Interner Pfad "Platz/relativer Pfad", damit gleiche Namen nicht kollidieren.
const roots = [null, null], saved = [null, null], SIDE = ['Links', 'Rechts'];
async function useDir(slot, dir) {
  $('info').textContent = 'Lese Ordner …';
  const out = [];
  await walk(dir, '', out);
  if (!out.length) {
    $('info').textContent = summary || 'Kein Ordner geöffnet';
    toast(`⚠ In „${esc(dir.name)}“ liegen keine .md- oder .pdf-Dateien, auch nicht in Unterordnern.<br><small>Wähle den Ordner, in dem deine Notizen bzw. Papers liegen.</small>`, true);
    return false;
  }
  $('info').textContent = 'Lese Notizen …';
  for (const f of out) {
    f.rel = f.path; f.path = slot + '/' + f.rel; f.root = slot;
    if (f.type === 'md') f.text = await (await f.handle.getFile()).text();
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel, 'de'));
  roots[slot] = { name: dir.name, handle: dir, files: out, ann: await loadStore(dir, 'ann'), sum: await loadStore(dir, 'sum'), chk: await loadStore(dir, 'chk'), done: await loadStore(dir, 'done') };
  rebuild();
  const n = t => out.filter(f => f.type === t).length;
  toast(`✓ „${esc(dir.name)}“ ${slot ? 'rechts' : 'links'} geöffnet: ${n('md')} Notizen, ${n('pdf')} PDFs${out.some(f => f.rel.includes('/')) ? ' (mit Unterordnern)' : ''}.`);
  return true;
}
function rebuild() {
  files = roots.flatMap(r => r?.files || []);
  urls.forEach(URL.revokeObjectURL); urls.clear(); fullTexts.clear();
  buildRefs();
  const n = t => files.filter(f => f.type === t).length;
  summary = $('info').textContent = files.length ? `${n('md')} Notizen · ${n('pdf')} PDFs` : 'Kein Ordner geöffnet';
  $('c-md').textContent = n('md'); $('c-pdf').textContent = n('pdf');
  $('c-un').textContent = files.filter(f => f.type === 'pdf' && !f.refs.length).length;
  $('open0').querySelector('span').textContent = roots[0]?.name || 'Ordner wählen';
  $('open1').querySelector('span').textContent = roots[1]?.name || 'optional';
  $('close1').hidden = !roots[1];
  document.body.classList.toggle('two', !!(roots[0] && roots[1]));
  if (roots[0] && roots[1] && panes.length < 2) addPane();
  updReconnect();
  renderList();
  recheckNotes();
  refreshChecklists();
  resetMatches();
  loadPlan();
  indexPdfs();
}
// Ordner übernehmen (aus dem Dialog oder per Ziehen aus dem Explorer) und für ↻ merken
async function useFolder(slot, dir) {
  try { if (await dir.requestPermission({ mode: 'readwrite' }) !== 'granted') await dir.requestPermission({ mode: 'read' }); } catch { /* lesend reicht */ }
  if (!await useDir(slot, dir)) return; // leerer Ordner: Dialog bleibt offen
  $('pickdlg').hidden = true;
  saved[slot] = dir;
  await kv('readwrite', s => s.put(dir, 'dir' + slot));
  updReconnect();
}
async function pick(slot) {
  if (!window.showDirectoryPicker) return alert('Bitte Chrome, Edge oder Opera verwenden (Ordnerzugriff wird sonst nicht unterstützt).');
  const dir = await showDirectoryPicker({ id: 'slot' + slot, mode: 'readwrite' }).catch(() => null);
  if (dir) useFolder(slot, dir);
}
// Erst erklären: Der Windows-Dialog zeigt nur Ordner, keine Dateien
function openPick(slot) {
  $('help').hidden = $('ai').hidden = $('focus').hidden = true;
  $('pickdlg').hidden = false;
  $('pickdlg').dataset.slot = slot;
  $('pickt').textContent = slot ? 'Ordner für rechts (z. B. Papers)' : 'Ordner für links (z. B. Notizen)';
  const last = saved[slot] && !roots[slot] ? saved[slot].name : '';
  $('picklast').hidden = !last;
  $('picklast').querySelector('span').textContent = last;
}
$('open0').onclick = () => openPick(0);
$('open1').onclick = () => openPick(1);
$('pickx').onclick = () => $('pickdlg').hidden = true;
$('pickgo').onclick = () => pick(+$('pickdlg').dataset.slot);
$('picklast').onclick = () => useFolder(+$('pickdlg').dataset.slot, saved[+$('pickdlg').dataset.slot]);
$('close1').onclick = async () => { roots[1] = saved[1] = null; await kv('readwrite', s => s.delete('dir1')); rebuild(); };
function updReconnect() {
  const todo = saved.map((d, i) => d && !roots[i] ? d.name : null).filter(Boolean);
  $('reconnect').hidden = !todo.length;
  $('reconnect').querySelector('span').textContent = todo.join(' + ');
}
$('reconnect').onclick = async () => {
  for (const i of [0, 1]) if (saved[i] && !roots[i])
    try {
      // Schreiben nur für die Markierungsdatei; wird es abgelehnt, geht es nur lesend weiter
      let p = await saved[i].requestPermission({ mode: 'readwrite' });
      if (p !== 'granted') p = await saved[i].requestPermission({ mode: 'read' });
      if (p === 'granted') await useDir(i, saved[i]);
    } catch { /* zweite Abfrage braucht evtl. einen weiteren Klick */ }
  updReconnect();
};
(async () => {
  saved[0] = await kv('readonly', s => s.get('dir0')) ?? await kv('readonly', s => s.get('dir')); // 'dir' = Speicherplatz der alten Version
  saved[1] = await kv('readonly', s => s.get('dir1'));
  updReconnect();
})();

// --- PDF-Index: Metadaten + Text der ersten 2 Seiten, im localStorage zwischengespeichert ---
let indexRun = 0;
async function indexPdfs() {
  const run = ++indexRun, todo = files.filter(f => f.type === 'pdf');
  for (const [i, f] of todo.entries()) {
    if (run !== indexRun) return; // neuer Ordner geladen: dieser Lauf ist überholt
    $('progress').style.width = (100 * (i + 1) / todo.length) + '%';
    try {
      const file = await f.handle.getFile();
      const key = 'idx|' + f.rel + '|' + file.size + '|' + file.lastModified;
      let meta = JSON.parse(localStorage[key] || 'null');
      if (!meta) {
        $('info').textContent = `Indexiere PDFs ${i + 1} / ${todo.length} …`;
        const doc = await (await getPdfjs()).getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        const info = (await doc.getMetadata().catch(() => ({}))).info || {};
        let text = '';
        for (let p = 1; p <= Math.min(2, doc.numPages); p++)
          text += (await (await doc.getPage(p)).getTextContent()).items.map(it => it.str).join(' ') + ' ';
        meta = { title: (info.Title || '').trim(), author: (info.Author || '').trim(), text: text.replace(/\s+/g, ' ').trim().slice(0, 3000), pages: doc.numPages };
        doc.destroy();
        try { localStorage[key] = JSON.stringify(meta); } catch { /* Speicher voll: nur ohne Cache weiter */ }
      }
      f.meta = meta;
    } catch (e) { f.meta = { title: '', author: '', text: '', err: String(e) }; }
    f.hay = null;
    if (i % 5 === 4 || i === todo.length - 1) renderList();
  }
  $('info').textContent = summary;
  resetMatches(); // Titel und Text der PDFs sind jetzt da
  refreshRead();
  setTimeout(() => $('progress').style.width = 0, 600);
}

// --- Seitenleiste ---
const norm = s => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hl = (s, terms) => terms.reduce((h, t) => h.replace(new RegExp('(' + esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>'), esc(s));
function label(f) {
  if (f.type === 'md') return f.name.replace(/\.md$/i, '');
  const m = f.meta;
  if (m?.title && m.title.length > 4 && !/^(microsoft word|untitled|doi:|10\.\d{4}|\S+\.(docx?|pdf|tex|dvi)$)/i.test(m.title)) return m.title;
  return m?.text ? m.text.slice(0, 90) : f.name;
}
function renderList() {
  const raw = $('q').value.trim().split(/\s+/).filter(Boolean), terms = raw.map(norm);
  const open = new Set(panes.map(p => p.path));
  const html = {}, two = roots[0] && roots[1];
  if (!files.length) {
    $('list').innerHTML = '<div class="empty">' + icon('folder') + '<b>Noch kein Ordner geöffnet</b><p>Ordner aus dem Explorer hierher ziehen oder oben auf „Links“ klicken. Liegen die Papers woanders, den zweiten Ordner über „Rechts“ dazunehmen.</p></div>';
    return;
  }
  // PDFs: wie oft aus Notizen verlinkt; Notizen: wie viele PDF-Belege sie enthalten
  const citeN = f => f.type === 'pdf' ? f.refs.length : f.cites || 0;
  const sorted = sortBy === 'cited' ? [...files].sort((a, b) => citeN(b) - citeN(a))
    : sortBy === 'az' ? [...files].sort((a, b) => label(a).localeCompare(label(b), 'de')) : files;
  for (const f of sorted) {
    if (filter === 'un' ? f.type !== 'pdf' || f.refs.length : filter === 'done' ? f.type !== 'pdf' || !isRead(f) : filter !== 'all' && f.type !== filter) continue;
    // Notizen werden im Volltext durchsucht, PDFs über Titel, Autor und die ersten 2 Seiten
    const hay = f.hay ??= norm([f.rel, f.text, f.meta?.title, f.meta?.author, f.meta?.text, ...(roots[f.root].ann[f.rel] || []).map(a => a.text + ' ' + a.note), sumOf(f)?.title, sumOf(f)?.summary].join(' '));
    if (!terms.every(t => hay.includes(t))) continue;
    let snip = '';
    const body = f.text || f.meta?.text;
    if (terms.length && body) {
      const at = norm(body).indexOf(terms[0]);
      if (at >= 0) snip = '…' + body.slice(Math.max(0, at - 40), at + 100).replace(/\s+/g, ' ') + '…';
    }
    const author = /^(user|admin(istrator)?|author|owner|unknown|.{0,2})$/i.test(f.meta?.author || '') ? '' : f.meta.author;
    const sub = [author, f.rel].filter(Boolean).join(' · ');
    const refs = f.type !== 'pdf' ? (f.cites ? `<span class="refs" title="PDF-Belege (Links auf PDFs) in dieser Notiz">❝ ${f.cites} Beleg${f.cites > 1 ? 'e' : ''}</span>` : '')
      : f.refs.length ? `<span class="refs" title="${f.refs.length}× aus ${noteCount(f)} Notiz${noteCount(f) > 1 ? 'en' : ''} verlinkt">↩ ${f.refs.length}× · ${noteCount(f)} Notiz${noteCount(f) > 1 ? 'en' : ''}</span>` : '<span class="refs no">nicht zitiert</span>';
    html[f.root + f.type] = (html[f.root + f.type] || '') + `<div class="item${open.has(f.path) ? ' open' : ''}${f.type === 'pdf' && isRead(f) ? ' read' : ''}" draggable="true" data-path="${esc(f.path)}" title="${esc(roots[f.root].name + '/' + f.rel)}"><span class="badge ${f.type}">${f.type.toUpperCase()}</span><div>`
      + `<div class="t">${hl(label(f), raw)}</div><div class="f">${refs}${annCount(f) ? ` <span class="refs" title="Markierungen und Notizen in diesem PDF">✎ ${annCount(f)}</span>` : ''}${sumOf(f) ? ' <span class="refs" title="Zusammenfassung vorhanden">✦</span>' : ''} ${esc(sub)}</div>`
      + (snip ? `<div class="s">${hl(snip, raw)}</div>` : '') + '</div>'
      + (f.type === 'pdf' ? `<button class="tick" title="${isRead(f) ? 'Fertig gelesen – Klick: zurücknehmen' : 'Als fertig gelesen abhaken'}">${isRead(f) ? '✓' : '○'}</button>` : '') + '</div>';
  }
  const shown = t => filter === 'all' || filter === t || ((filter === 'un' || filter === 'done') && t === 'pdf');
  $('c-done').textContent = files.filter(f => f.type === 'pdf' && isRead(f)).length;
  let out = '';
  const cnt = k => (html[k]?.match(/class="item/g) || []).length;
  roots.forEach((r, i) => {
    if (r) for (const t of ['md', 'pdf']) if (shown(t) && r.files.some(f => f.type === t))
      out += `<details data-k="${i + t}"${collapsed.has(i + t) ? '' : ' open'}><summary>${t === 'md' ? 'Notizen' : 'PDFs'} <span class="cnt">${cnt(i + t)}</span><span class="fold" title="${SIDE[i]}er Ordner">${icon('folder')} ${esc(r.name)}</span></summary>${html[i + t] || '<div class="none">Keine Treffer</div>'}</details>`;
  });
  $('list').innerHTML = out || '<div class="none">Keine Treffer</div>';
}
$('q').oninput = renderList;
let sortBy = localStorage.sortBy || 'folder';
$('sort').value = sortBy;
$('sort').onchange = () => { sortBy = localStorage.sortBy = $('sort').value; renderList(); };
const collapsed = new Set(JSON.parse(localStorage.collapsed || '[]'));
$('list').addEventListener('toggle', e => {
  const k = e.target.dataset?.k; if (!k) return;
  e.target.open ? collapsed.delete(k) : collapsed.add(k);
  localStorage.collapsed = JSON.stringify([...collapsed]);
}, true);
$('helpbtn').onclick = () => { $('ai').hidden = $('focus').hidden = true; $('help').hidden = !$('help').hidden; };
$('helpx').onclick = () => $('help').hidden = true;
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('help').hidden = $('ai').hidden = $('focus').hidden = $('pickdlg').hidden = true; });
$('chips').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  filter = b.dataset.f;
  $('chips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  renderList();
};
// Bei zwei Ordnern öffnet jede Datei auf der Seite ihres Ordners, sonst in der markierten Spalte
$('list').onclick = e => {
  const it = e.target.closest('.item'); if (!it) return;
  const f = files.find(x => x.path === it.dataset.path);
  if (e.target.closest('.tick')) return toggleRead(f);
  const pane = !(roots[0] && roots[1]) ? active : f.root === 0 ? panes[0] : panes.at(-1);
  setActive(pane);
  openFile(pane, f.path, { term: $('q').value.trim().split(/\s+/)[0] });
};
$('toggle').onclick = () => $('side').classList.toggle('hidden');
const themeLabel = () => $('theme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀' : '☾';
$('theme').onclick = () => { localStorage.theme = document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; themeLabel(); };
themeLabel();
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('q').focus(); } });
