'use strict';
// §-Zeichen vor Zitaten und die Zitat-Checkliste als Spalte.
// In der Markdown-Datei ist § nur ein Zeichen (stört Obsidian & Co. nicht); hier markiert es ein Zitat zum Abhaken.

const CHK = ':zitate'; // Pfad einer Checklisten-Spalte
// § (nicht vor einer Zahl wie „§ 5 SchulG“), danach höchstens 120 Zeichen bis zum Zitat in derselben Zeile
const SIG_RE = /§(?!\s*\d)[^„“"\n§]{0,120}?(?:„([^“\n]{3,}?)“|“([^”\n]{3,}?)”|"([^"\n]{3,}?)")/g;
const qkey = (f, t) => f.rel + '|' + qn(t).slice(0, 80);
const isDone = (f, key) => !!roots[f.root]?.chk?.[key];
const chkView = Object.assign({ scope: 'all', hide: false }, JSON.parse(localStorage.chkView || '{}'));
const chkStatus = new Map(); // key -> Ergebnis von judge()

// Alle §-Zitate einer Notiz, mit dem PDF-Link davor in derselben Zeile (sonst dem letzten davor)
function sigQuotes(f) {
  const out = [];
  let carry = null;
  f.text.split('\n').forEach(line => {
    if (/^#/.test(line)) carry = null; // neuer Abschnitt: kein Link von oben übernehmen
    const links = [...line.matchAll(PDF_LINK)].map(m => ({ at: m.index, href: m[1] + (m[2] ? '#page=' + m[2] : '') }));
    for (const m of line.matchAll(SIG_RE)) {
      const t = m[1] || m[2] || m[3], l = links.filter(x => x.at < m.index).pop() || links[0] || carry;
      const pdf = l && resolve(f.path, l.href);
      out.push({ f, t, key: qkey(f, t), pdf: pdf?.type === 'pdf' ? pdf : null, lp: l ? pageOf(l.href) : null, hadLink: !!l });
    }
    if (links.length) carry = links.at(-1);
  });
  return out;
}

// In der gerenderten Notiz: § hervorheben und mit dem folgenden Zitat verbinden
function markSigs(f, body) {
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = [];
  for (let n; (n = w.nextNode());) if (/§(?!\s*\d)/.test(n.data)) nodes.push(n);
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    n.data.split(/(§(?!\s*\d))/).forEach(part => {
      if (part !== '§') return part && frag.append(part);
      const s = document.createElement('span'); s.className = 'sig'; s.textContent = '§'; frag.append(s);
    });
    n.replaceWith(frag);
  }
  for (const s of body.querySelectorAll('.sig')) {
    const block = s.closest('li, p, td, blockquote') || body;
    const q = [...block.querySelectorAll('.q')].find(q => s.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!q) continue;
    const between = document.createRange(); between.setStartAfter(s); between.setEndBefore(q);
    const gap = between.toString();
    if (gap.length > 120 || /[„“"§]/.test(gap)) continue;
    s.dataset.key = q.dataset.key = qkey(f, q.dataset.q);
    s.title = 'Zitat für die Checkliste – Klick: abhaken';
    s.classList.toggle('done', isDone(f, s.dataset.key));
  }
}

function toggleChk(f, key) {
  if (!f) return;
  const r = roots[f.root];
  r.chk ??= {};
  if (r.chk[key]) delete r.chk[key]; else r.chk[key] = Date.now();
  saveStore(f.root, 'chk');
  for (const s of document.querySelectorAll('.sig[data-key]')) if (s.dataset.key === key) s.classList.toggle('done', !!r.chk[key]);
  refreshChecklists();
}

// --- Checkliste als Spalte ---
async function openChecklist(pane) {
  closePdf(pane);
  pane.path = CHK; pane.page = null;
  pane.el.querySelector('.title').innerHTML = '<span class="badge sigb">§</span> Zitat-Checkliste';
  pane.el.querySelector('.sub').textContent = '§ vor einem Zitat in deinen Notizen nimmt es hier auf';
  pane.el.querySelector('.pg').hidden = true;
  const pt = pane.el.querySelector('.pt');
  pt.innerHTML = '<button data-reload title="Notizen neu einlesen, z. B. nachdem du in Obsidian § ergänzt hast">↻ Neu einlesen</button>';
  pt.classList.remove('none');
  setActive(pane);
  renderList();
  await reloadNotes();
}
async function reloadNotes() {
  for (const f of files) if (f.type === 'md') f.text = await (await f.handle.getFile()).text();
  refreshChecklists();
}
function refreshChecklists() { for (const p of panes) if (p.path === CHK) renderChecklist(p); }

function renderChecklist(pane) {
  const body = pane.el.querySelector('.pb'), top = body.scrollTop;
  const shown = new Set(panes.filter(p => p !== pane).map(p => p.path));
  const groups = files.filter(f => f.type === 'md' && (chkView.scope === 'all' || shown.has(f.path)))
    .map(f => [f, sigQuotes(f)]).filter(([, qs]) => qs.length);
  const all = groups.flatMap(([, qs]) => qs), done = all.filter(q => isDone(q.f, q.key)).length;
  pane.chk = all;
  const item = q => {
    const d = isDone(q.f, q.key), st = chkStatus.get(q.key);
    if (d && chkView.hide) return '';
    return `<div class="ci${d ? ' done' : ''}" data-i="${all.indexOf(q)}"><input type="checkbox"${d ? ' checked' : ''} title="Abhaken">`
      + `<div class="ct" title="Klick: Stelle im PDF zeigen">„${esc(q.t)}“<small>${q.pdf ? esc(label(q.pdf)) + (q.lp ? ' · S. ' + q.lp : '') : q.hadLink ? 'PDF nicht im Ordner' : 'kein PDF-Link'}</small></div>`
      + `<span class="qb ${st?.st || 'wait'}" title="${esc(st?.tip || 'wird geprüft …')}">${st ? QST[st.st][0] : '…'}</span></div>`;
  };
  body.innerHTML = `<div class="chk"><div class="chkh">`
    + `<div class="chkp"><b>${done} / ${all.length}</b> abgehakt<progress value="${done}" max="${all.length || 1}"></progress></div>`
    + `<div class="row"><span class="seg"><button data-scope="all" class="${chkView.scope === 'all' ? 'on' : ''}">Alle Notizen</button><button data-scope="open" class="${chkView.scope === 'open' ? 'on' : ''}" title="Nur Notizen, die in einer anderen Spalte offen sind">Offene Notiz</button></span>`
    + `<span class="small"><input type="checkbox" data-hide${chkView.hide ? ' checked' : ''}> Abgehakte ausblenden</span></div></div>`
    + (groups.map(([f, qs]) => `<section><h4 data-note="${esc(f.path)}" title="Notiz öffnen">${esc(label(f))} <small>${qs.filter(q => isDone(f, q.key)).length}/${qs.length}</small></h4>${qs.map(item).join('')}</section>`).join('')
      || `<div class="empty"><b>Noch keine Zitate mit §</b><p>Setz in deiner Notiz ein <b>§</b> direkt vor ein Zitat, z. B. <code>- [S. 12](paper.pdf#page=3): §„Wortlaut …“</code>. Danach hier auf ↻ Neu einlesen.</p></div>`)
    + '</div>';
  body.scrollTop = top;
  fillStatus(pane, all);
}
// Prüfstatus der Zitate nacheinander im Hintergrund ermitteln
async function fillStatus(pane, all) {
  const run = pane.chkRun = (pane.chkRun || 0) + 1;
  for (const [i, q] of all.entries()) {
    if (chkStatus.has(q.key)) continue;
    chkStatus.set(q.key, await judge(q.pdf, q.t, q.lp, q.hadLink));
    if (pane.chkRun !== run || pane.path !== CHK) return;
    const b = pane.el.querySelector(`.ci[data-i="${i}"] .qb`), st = chkStatus.get(q.key);
    if (b) { b.className = 'qb ' + st.st; b.textContent = QST[st.st][0]; b.title = st.tip; }
  }
}

$('chkbtn').onclick = () => {
  const have = panes.find(p => p.path === CHK);
  if (have) return setActive(have), have.el.scrollIntoView({ inline: 'nearest' });
  openChecklist(panes.find(p => !p.path) || addPane());
};
$('panes').addEventListener('change', e => {
  const pane = panes.find(p => p.el.contains(e.target));
  if (pane?.path !== CHK) return;
  if (e.target.matches('[data-hide]')) { chkView.hide = e.target.checked; localStorage.chkView = JSON.stringify(chkView); return renderChecklist(pane); }
  const q = pane.chk[e.target.closest('.ci')?.dataset.i];
  if (q) toggleChk(q.f, q.key);
});
$('panes').addEventListener('click', async e => {
  const pane = panes.find(p => p.el.contains(e.target));
  if (pane?.path !== CHK) return;
  if (e.target.closest('[data-reload]')) return reloadNotes();
  const sc = e.target.closest('[data-scope]');
  if (sc) { chkView.scope = sc.dataset.scope; localStorage.chkView = JSON.stringify(chkView); return renderChecklist(pane); }
  const h = e.target.closest('[data-note]');
  if (h) return openFile(panes.find(p => p !== pane && p.path === h.dataset.note) || neighbour(pane), h.dataset.note);
  const q = pane.chk[e.target.closest('.ct, .qb')?.closest('.ci')?.dataset.i];
  if (!q) return;
  if (!q.pdf) return showInNote(pane, q);
  // PDF in die Spalte, in der schon ein PDF steht (die Notiz bleibt stehen)
  const isPdf = p => files.find(f => f.path === p.path)?.type === 'pdf';
  const target = panes.find(p => p.path === q.pdf.path) || panes.find(p => p !== pane && isPdf(p)) || panes.find(p => p !== pane && !p.path) || addPane();
  await openFile(target, q.pdf.path, { page: q.lp || undefined });
  showQuote(target, q.pdf, q.t, q.lp, true);
});
async function showInNote(pane, q) {
  const target = panes.find(p => p !== pane && p.path === q.f.path) || neighbour(pane);
  if (target.path !== q.f.path) await openFile(target, q.f.path);
  const el = [...target.el.querySelectorAll('.q[data-key]')].find(x => x.dataset.key === q.key);
  el?.scrollIntoView({ block: 'center' });
  el?.classList.add('flashq');
  setTimeout(() => el?.classList.remove('flashq'), 2500);
  toast(q.hadLink ? 'Das verlinkte PDF liegt nicht im geöffneten Ordner.' : 'Kein PDF-Link bei diesem Zitat – Stelle in der Notiz gezeigt.');
}
