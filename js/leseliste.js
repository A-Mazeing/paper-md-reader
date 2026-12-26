'use strict';
// Fertig gelesen und Leseliste: Paper abhaken; importierte Lesereihenfolge als Todo-Spalte.

const TODO = ':leseliste'; // Pfad einer Leselisten-Spalte
let todoPlan = JSON.parse(localStorage.leseliste || 'null'); // {t, name, items}
let todoOrder = localStorage.todoOrder || 'bold', todoHide = localStorage.todoHide === '1';

const isRead = f => !!roots[f.root]?.done?.[f.rel];
function setRead(f, on) {
  const r = roots[f.root];
  r.done ??= {};
  if (on) r.done[f.rel] = Date.now(); else delete r.done[f.rel];
  saveStore(f.root, 'done');
}
// Häkchen am PDF (Liste oder Spalte): wirkt auch auf den passenden Eintrag der Leseliste
function toggleRead(f) {
  const on = !isRead(f), linked = (todoPlan?.items || []).filter(it => pdfOf(it) === f);
  setRead(f, on);
  if (linked.length) { linked.forEach(it => it.done = on ? Date.now() : 0); savePlan(); }
  refreshRead();
}
const itemDone = it => { const f = pdfOf(it); return !!it.done || (!!f && isRead(f)); };
function toggleItem(it) {
  const on = !itemDone(it), f = pdfOf(it);
  it.done = on ? Date.now() : 0;
  if (f) setRead(f, on);
  savePlan();
  refreshRead();
}
function refreshRead() {
  for (const b of document.querySelectorAll('.readbtn')) {
    const f = files.find(x => x.path === b.dataset.path);
    if (f) paintReadBtn(b, f);
  }
  renderList();
  refreshTodo();
}
function paintReadBtn(b, f) {
  const on = isRead(f);
  b.classList.toggle('on', on);
  b.textContent = on ? '✓ Fertig' : '○ Fertig?';
  b.title = on ? 'Als noch nicht gelesen markieren' : 'Als fertig gelesen abhaken';
}

// --- Speichern: im Browser und (wenn offen) im linken Ordner ---
const PLAN_FILE = '.paper-reader-leseliste.json';
let planTimer;
function savePlan() {
  todoPlan.t = Date.now();
  const json = JSON.stringify(todoPlan, null, 1);
  try { localStorage.leseliste = json; } catch { /* Speicher voll: Datei bleibt */ }
  clearTimeout(planTimer);
  planTimer = setTimeout(() => writePlan(json), 600);
}
async function writePlan(json) {
  const r = roots[0] || roots[1];
  if (!r) return;
  try {
    const w = await (await r.handle.getFileHandle(PLAN_FILE, { create: true })).createWritable();
    await w.write(json); await w.close();
  } catch { toast('⚠ Leseliste nur im Browser gesichert: Der Ordner erlaubt kein Speichern.'); }
}
// Beim Öffnen eines Ordners: die neuere Fassung gewinnt (z. B. von einem anderen Rechner synchronisiert)
async function loadPlan() {
  for (const r of roots) if (r) try {
    const p = JSON.parse(await (await (await r.handle.getFileHandle(PLAN_FILE)).getFile()).text());
    if (p.items && (!todoPlan || p.t > todoPlan.t)) { todoPlan = p; localStorage.leseliste = JSON.stringify(p); }
  } catch { /* noch keine Datei */ }
  refreshRead();
}

// --- Import: Markdown oder HTML mit Tabellen, in denen eine Spalte „Quelle“ heißt ---
const plain = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
function parsePlan(text, isHtml) {
  const doc = new DOMParser().parseFromString(isHtml ? text : marked.parse(text), 'text/html');
  const items = [];
  let stage = '', sub = '';
  for (const el of doc.body.querySelectorAll('h1, h2, h3, table, ol')) {
    const t = el.textContent.replace(/\s+/g, ' ').trim();
    if (el.tagName === 'H2') { stage = t; sub = ''; }
    else if (el.tagName === 'H3') sub = t;
    else if (el.tagName === 'OL' && /^Vorab/i.test(stage)) {
      for (const li of el.querySelectorAll(':scope > li')) {
        const src = li.textContent.replace(/\s+/g, ' ').trim();
        items.push({ stage, nr: '', src, url: '', sec: '', what: '', why: '', bold: true });
      }
    } else if (el.tagName === 'TABLE') {
      const rows = [...el.querySelectorAll('tr')].map(tr => [...tr.children]);
      const head = (rows[0] || []).map(c => c.textContent.trim().toLowerCase());
      const col = n => head.indexOf(n), q = col('quelle');
      if (q < 0) continue;
      for (const cells of rows.slice(1)) {
        const cell = n => cells[col(n)]?.textContent.replace(/\s+/g, ' ').trim() || '';
        const c = cells[q];
        if (!c?.textContent.trim()) continue;
        items.push({ stage: sub ? stage + ' · ' + sub : stage, nr: cell('nr.') || cell('nr'), src: cell('quelle').replace(/\s*°$/, ''),
          url: c.querySelector('a[href^="http"]')?.getAttribute('href') || '', sec: cell('papers'), what: cell('was lesen'), why: cell('wozu'),
          bold: !!c.querySelector('strong, b') });
      }
    }
  }
  return items;
}
function importPlan(text, name, isHtml) {
  const items = parsePlan(text, isHtml);
  if (!items.length) return toast('Keine Leseliste gefunden. Erwartet wird eine Tabelle mit einer Spalte <b>Quelle</b>.', true);
  // bereits Abgehaktes und von Hand zugeordnete PDFs behalten
  const old = new Map((todoPlan?.items || []).map(it => [plain(it.src), it]));
  for (const it of items) {
    const o = old.get(plain(it.src));
    it.done = o?.done || 0;
    if (o?.pdf !== undefined) it.pdf = o.pdf;
  }
  todoPlan = { name, items };
  savePlan();
  refreshRead();
  toast(`✓ Leseliste importiert: ${items.length} Einträge.`);
}

// --- PDF zum Eintrag finden ---
let matches = new Map();
const resetMatches = () => matches = new Map();
function pdfOf(it) {
  if (it.pdf !== undefined) return files.find(f => f.type === 'pdf' && f.root + '/' + f.rel === it.pdf) || null; // von Hand gewählt ('' = keins)
  const key = it.src + '|' + it.url;
  if (!matches.has(key)) matches.set(key, findPdf(it));
  return matches.get(key);
}
function findPdf(it) {
  const year = it.src.match(/\b(19|20)\d\d\b/)?.[0];
  if (!year) return null;
  // Umlaute stehen in Dateinamen als ö, o oder oe
  const uml = s => s.replace(/ä/gi, 'ae').replace(/ö/gi, 'oe').replace(/ü/gi, 'ue');
  const first = it.src.split(/\s*(?:&|,| u\. ?a\.| \d{4})/)[0].trim();
  const names = [...new Set([plain(first), plain(uml(first))])].filter(n => n.length > 2).map(n => n.replace(/ /g, ''));
  if (!names.length) return null;
  const tight = s => plain(s).replace(/ /g, '');
  const hasName = f => names.some(n => tight(f.name).includes(n));
  const only = list => { const u = [...new Set(list)]; return u.length === 1 ? u[0] : null; };

  // 1. In den Notizen: Abschnitt mit dem Link der Quelle -> dort verlinktes PDF mit passendem Namen
  if (it.url) {
    const near = [];
    for (const m of files) if (m.type === 'md') for (const part of (m.text || '').split(/\n(?=#{1,6}\s)/)) {
      if (!part.includes(it.url)) continue;
      const pdfs = [...part.matchAll(PDF_LINK)].map(x => resolve(m.path, x[1])).filter(f => f?.type === 'pdf');
      near.push(...pdfs.filter(f => hasName(f) || new Set(pdfs).size === 1));
    }
    if (only(near)) return only(near);
  }
  // 2. Dateiname mit Nachname und Jahr, sonst Nachname und Jahr in den PDF-Angaben
  const pdfs = files.filter(f => f.type === 'pdf');
  return only(pdfs.filter(f => hasName(f) && f.name.includes(year)))
    || only(pdfs.filter(f => hasName(f) && (f.meta?.text || '').includes(year) && !/\b(19|20)\d\d\b/.test(f.name)));
}

// --- Leseliste als Spalte ---
function openTodo(pane) {
  closePdf(pane);
  pane.path = TODO; pane.page = null;
  pane.el.querySelector('.title').innerHTML = '<span class="badge sigb">☑</span> Leseliste';
  pane.el.querySelector('.sub').textContent = 'Was du in welcher Reihenfolge liest';
  pane.el.querySelector('.pg').hidden = true;
  const pt = pane.el.querySelector('.pt');
  pt.innerHTML = '<button data-imp title="Markdown- oder HTML-Datei mit der Lesereihenfolge wählen">⇪ Importieren</button>';
  pt.classList.remove('none');
  pane.imp = false;
  setActive(pane);
  renderList();
  renderTodo(pane);
  pane.el.querySelector('.pb').scrollTop = 0;
}
function refreshTodo() { for (const p of panes) if (p.path === TODO) renderTodo(p); }

function renderTodo(pane) {
  const body = pane.el.querySelector('.pb'), top = body.scrollTop;
  const items = todoPlan?.items || [];
  const impBox = `<div class="imp"><p><b>Lesereihenfolge importieren</b></p>`
    + `<p class="small muted">In deinem Claude-Dokument: <b>⋯ → Exportieren → Markdown</b> und die Datei hier wählen. Oder das ganze Dokument markieren, kopieren und unten einfügen.</p>`
    + `<button class="primary" data-file>Datei wählen …</button><textarea data-paste rows="2" placeholder="… oder hier mit Strg+V einfügen"></textarea></div>`;
  if (!items.length) { body.innerHTML = `<div class="chk">${impBox}</div>`; return; }

  const done = items.map(itemDone), n = done.filter(Boolean).length;
  // „Zwei Durchgänge“: erst die fetten Quellen, dann der Rest
  const groups = todoOrder === 'bold'
    ? [['1. Durchgang: der rote Faden', items.filter(i => i.bold)], ['2. Durchgang: der Rest', items.filter(i => !i.bold)]]
    : [['', items]];
  const ordered = groups.flatMap(g => g[1]);
  pane.todo = ordered;
  const next = ordered.find(it => !itemDone(it));
  const choices = files.filter(f => f.type === 'pdf').sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const row = (it, i) => {
    const d = itemDone(it), f = pdfOf(it);
    return `<div class="ci${d ? ' done' : ''}${it === next ? ' next' : ''}" data-i="${i}"><input type="checkbox"${d ? ' checked' : ''} title="Fertig gelesen">`
      + `<div class="ct${f ? ' go' : ''}"${f ? ' title="Klick: PDF öffnen"' : ''}>${it === next ? '<span class="nx">Als Nächstes</span>' : ''}`
      + `${it.nr ? `<span class="nr">${esc(it.nr)}</span> ` : ''}${it.bold ? `<b>${esc(it.src)}</b>` : esc(it.src)}`
      + `<small>${esc([it.what, it.why].filter(Boolean).join(' — '))}</small>`
      + `<small>${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">Online ↗</a> ` : ''}${it.sec ? 'Papers ' + esc(it.sec) : ''}</small></div>`
      + (it.nr && choices.length ? `<button class="icon" data-assign title="${f ? 'PDF: ' + esc(f.name) + ' – ändern' : 'PDF zuordnen'}">${f ? '📄' : '＋'}</button>` : '')
      + '</div>';
  };
  let i = 0, html = '';
  for (const [title, list] of groups) {
    let stage = null;
    if (title && list.length) html += `<h3>${title} <small>${list.filter(itemDone).length}/${list.length}</small></h3>`;
    for (const it of list) {
      const idx = i++;
      if (todoHide && itemDone(it)) continue;
      if (it.stage !== stage) { stage = it.stage; html += `<h4>${esc(stage)}</h4>`; }
      html += row(it, idx);
    }
  }
  body.innerHTML = `<div class="chk"><div class="chkh">`
    + `<div class="chkp"><b>${n} / ${items.length}</b> gelesen<progress value="${n}" max="${items.length}"></progress></div>`
    + `<div class="row"><span class="seg"><button data-order="bold" class="${todoOrder === 'bold' ? 'on' : ''}" title="Erst die fetten Quellen von oben nach unten, dann der Rest">Zwei Durchgänge</button><button data-order="nr" class="${todoOrder === 'nr' ? 'on' : ''}">Der Reihe nach</button></span>`
    + `<span class="small"><input type="checkbox" data-hide${todoHide ? ' checked' : ''}> Fertige ausblenden</span></div></div>`
    + (pane.imp ? impBox : '') + `<section>${html || '<div class="none">Alles gelesen 🎉</div>'}</section></div>`;
  body.scrollTop = top;
}

function assign(pane, it, btn) {
  const sel = document.createElement('select');
  sel.className = 'asg';
  const cur = pdfOf(it);
  sel.innerHTML = '<option value="">– kein PDF –</option>' + files.filter(f => f.type === 'pdf').sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map(f => `<option value="${esc(f.root + '/' + f.rel)}"${f === cur ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  sel.onchange = () => {
    it.pdf = sel.value;
    const f = pdfOf(it);
    if (f && it.done) setRead(f, true);
    savePlan();
    refreshRead();
  };
  btn.replaceWith(sel);
  sel.focus();
}
async function openFromTodo(pane, f) {
  const isPdf = p => files.find(x => x.path === p.path)?.type === 'pdf';
  const target = panes.find(p => p.path === f.path) || panes.find(p => p !== pane && isPdf(p)) || panes.find(p => p !== pane && !p.path) || panes.find(p => p !== pane && p.path !== CHK) || addPane();
  await openFile(target, f.path);
}

const planInput = Object.assign(document.createElement('input'), { type: 'file', accept: '.md,.markdown,.html,.htm,.txt', hidden: true });
document.body.append(planInput);
planInput.onchange = async () => {
  const file = planInput.files[0];
  if (file) { panes.forEach(p => p.imp = false); importPlan(await file.text(), file.name, /\.html?$/i.test(file.name)); }
  planInput.value = '';
};

$('todobtn').onclick = () => {
  const have = panes.find(p => p.path === TODO);
  if (have) return setActive(have), have.el.scrollIntoView({ inline: 'nearest' });
  openTodo(panes.find(p => !p.path) || addPane());
};
const todoPane = e => { const p = panes.find(x => x.el.contains(e.target)); return p?.path === TODO ? p : null; };
$('panes').addEventListener('click', e => {
  const pane = todoPane(e);
  if (!pane) return;
  if (e.target.closest('[data-imp]')) { if (!todoPlan?.items.length) return planInput.click(); pane.imp = !pane.imp; renderTodo(pane); pane.el.querySelector('.pb').scrollTop = 0; return; }
  if (e.target.closest('[data-file]')) return planInput.click();
  const o = e.target.closest('[data-order]');
  if (o) { todoOrder = localStorage.todoOrder = o.dataset.order; return renderTodo(pane); }
  if (e.target.closest('a, select, input, textarea')) return;
  const it = pane.todo?.[e.target.closest('.ci')?.dataset.i];
  if (!it) return;
  const as = e.target.closest('[data-assign]');
  if (as) return assign(pane, it, as);
  if (e.target.closest('.ct')) {
    const f = pdfOf(it);
    if (f) return openFromTodo(pane, f);
    toast(files.length ? 'Zu diesem Eintrag ist kein PDF zugeordnet – mit <b>＋</b> rechts wählen oder den Online-Link nutzen.' : 'Öffne zuerst deinen Ordner mit den Papers.');
  }
});
$('panes').addEventListener('change', e => {
  const pane = todoPane(e);
  if (!pane) return;
  if (e.target.matches('[data-hide]')) { todoHide = e.target.checked; localStorage.todoHide = todoHide ? '1' : ''; return renderTodo(pane); }
  if (e.target.matches('input[type=checkbox]')) { const it = pane.todo[e.target.closest('.ci').dataset.i]; if (it) toggleItem(it); }
});
$('panes').addEventListener('paste', e => {
  if (!e.target.matches('[data-paste]')) return;
  e.preventDefault();
  const html = e.clipboardData.getData('text/html'), isHtml = /<table/i.test(html);
  panes.forEach(p => p.imp = false);
  importPlan(isHtml ? html : e.clipboardData.getData('text/plain'), 'Zwischenablage', isHtml);
});
