'use strict';
// PDF-Ansicht (pdf.js) mit Markierungen, Notizen und Markdown-Export

// --- PDF-Viewer (pdf.js) mit Markierungen und Notizen ---
// Gespeichert je Ordner in der Datei .paper-reader-markierungen.json (Kopie im Browser als Sicherung):
// { "relativer/pfad.pdf": [ {id, page, rects:[{p,x,y,w,h} in Anteilen der Seite], text, note, color, t} ] }
const STORES = { ann: '.paper-reader-markierungen.json', sum: '.paper-reader-zusammenfassungen.json', chk: '.paper-reader-zitate.json', done: '.paper-reader-gelesen.json' };
const COLORS = { gelb: '#ffd43b', grün: '#69db7c', blau: '#4dabf7', rot: '#ff8787' };
const annOf = f => (roots[f.root].ann[f.rel] ??= []);
const annCount = f => roots[f.root]?.ann?.[f.rel]?.length || 0;
async function loadStore(dir, k) {
  try { return JSON.parse(await (await (await dir.getFileHandle(STORES[k])).getFile()).text()); }
  catch { return JSON.parse(localStorage[k + '|' + dir.name] || '{}'); }
}
const saveTimers = {};
function saveStore(slot, k) {
  const r = roots[slot], json = JSON.stringify(r[k], null, 1);
  try { localStorage[k + '|' + r.name] = json; } catch { /* Browser-Sicherung voll: Datei bleibt maßgeblich */ }
  clearTimeout(saveTimers[slot + k]);
  saveTimers[slot + k] = setTimeout(async () => {
    try {
      const w = await (await r.handle.getFileHandle(STORES[k], { create: true })).createWritable();
      await w.write(json); await w.close();
    } catch {
      toast('⚠ Nur im Browser gesichert: Der Ordner erlaubt kein Speichern.<br><small>Ordner neu wählen und „Änderungen zulassen“ bestätigen, dann landet es in der Datei ' + STORES[k] + '.</small>');
    }
  }, 600);
}
function saveAnn(f) {
  const r = roots[f.root];
  for (const k in r.ann) if (!r.ann[k].length) delete r.ann[k];
  f.hay = null;
  saveStore(f.root, 'ann');
}

let viewerLibP;
const getViewerLib = () => viewerLibP ??= getPdfjs().then(m => {
  globalThis.pdfjsLib = m; // pdf_viewer.mjs erwartet die Bibliothek global
  document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${PDFJS_WEB}pdf_viewer.css">`);
  return import(PDFJS_WEB + 'pdf_viewer.mjs');
});
function closePdf(pane) { if (speaking?.pane === pane) stopSpeak(); pane.pdf?.doc.destroy(); pane.pdf = null; }

async function openPdf(pane, f, page) {
  if (pane.pdf?.f === f) {
    const v = pane.pdf.viewer;
    if (page) v.currentPageNumber = page;
    pane.page = v.currentPageNumber;
    pane.el.querySelector('.pg').textContent = `S. ${v.currentPageNumber} / ${v.pagesCount}`;
    return;
  }
  closePdf(pane);
  const body = pane.el.querySelector('.pb');
  body.innerHTML = '<div class="pdfwrap"><div class="vc"><div class="pdfViewer"></div></div><aside class="annp marks" hidden></aside><aside class="annp sump" hidden></aside><div class="rmbar" hidden></div><div class="seltools" hidden></div></div>';
  const [lib, pdfjs] = await Promise.all([getViewerLib(), getPdfjs()]);
  const container = body.querySelector('.vc'), panel = body.querySelector('.marks'), tools = body.querySelector('.seltools');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await (await f.handle.getFile()).arrayBuffer()) }).promise;
  if (pane.path !== f.path || !body.contains(container)) return doc.destroy(); // inzwischen andere Datei gewählt
  const eventBus = new lib.EventBus(), linkService = new lib.PDFLinkService({ eventBus });
  const viewer = new lib.PDFViewer({ container, viewer: container.firstChild, eventBus, linkService, annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE });
  linkService.setViewer(viewer);
  pane.pdf = { f, doc, viewer, fit: true };
  eventBus.on('pagesinit', () => { viewer.currentScaleValue = 'page-width'; if (page) viewer.currentPageNumber = page; pane.el.querySelector('.pg').textContent = `S. ${viewer.currentPageNumber} / ${doc.numPages}`; });
  eventBus.on('pagerendered', e => drawHl(pane, e.pageNumber));
  eventBus.on('pagechanging', e => { pane.page = e.pageNumber; pane.el.querySelector('.pg').textContent = `S. ${e.pageNumber} / ${doc.numPages}`; });
  viewer.setDocument(doc); linkService.setDocument(doc);
  new ResizeObserver(() => { if (pane.pdf?.viewer === viewer && pane.pdf.fit && container.clientWidth > 0) viewer.currentScaleValue = 'page-width'; }).observe(container);
  container.addEventListener('mouseup', () => setTimeout(() => selTools(pane)));
  container.addEventListener('click', e => clickHl(pane, e));
  container.addEventListener('scroll', () => tools.hidden = true);
  panel.addEventListener('click', e => panelClick(pane, e));
  body.querySelector('.sump').addEventListener('click', e => sumClick(pane, e));
  panel.addEventListener('input', e => {
    const a = annOf(f).find(x => x.id === e.target.closest('.ann')?.dataset.id);
    if (a) { a.note = e.target.value; saveAnn(f); }
  });
}

// Innenmaß der Seite (ohne Rahmen) = Bezug für alle Markierungen
const box = el => { const r = el.getBoundingClientRect(); return { left: r.left + el.clientLeft, top: r.top + el.clientTop, width: el.clientWidth, height: el.clientHeight }; };

function drawHl(pane, n) {
  const pv = pane.pdf?.viewer.getPageView(n - 1);
  if (!pv) return;
  pv.div.querySelector('.hl-layer')?.remove();
  const layer = document.createElement('div');
  layer.className = 'hl-layer';
  for (const a of annOf(pane.pdf.f)) for (const r of a.rects) if (r.p === n)
    layer.insertAdjacentHTML('beforeend', `<div style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;background:${COLORS[a.color]}"></div>`);
  pv.div.append(layer);
}
// alle Spalten, die dieses PDF zeigen, neu zeichnen
function refreshAnn(f) {
  for (const p of panes) if (p.pdf?.f === f) {
    for (let i = 0; i < p.pdf.viewer.pagesCount; i++) if (p.pdf.viewer.getPageView(i)?.renderingState === 3) drawHl(p, i + 1);
    renderPanel(p);
    const c = p.el.querySelector('.annc'); if (c) c.textContent = annCount(f);
  }
  renderList();
}

// Auswahl im Textlayer -> Rechtecke je Seite, Zeilenstücke zusammengefasst
function selRects(pane) {
  const sel = getSelection(), vc = pane.el.querySelector('.vc');
  if (!vc || sel.isCollapsed || !sel.rangeCount || !vc.contains(sel.anchorNode)) return null;
  const pages = [...vc.querySelectorAll('.page')], rs = [];
  for (const cr of sel.getRangeAt(0).getClientRects()) {
    if (cr.width < 2 || cr.height < 2) continue;
    const cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
    const pg = pages.find(d => { const b = d.getBoundingClientRect(); return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom; });
    if (!pg) continue;
    const b = box(pg), r = { p: +pg.dataset.pageNumber, x: (cr.left - b.left) / b.width, y: (cr.top - b.top) / b.height, w: cr.width / b.width, h: cr.height / b.height };
    if (r.h < 0.08) rs.push(r); // große Kästen (ganze Absätze/Seiten) sind keine Textzeilen
  }
  rs.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
  const out = [];
  for (const r of rs) {
    const l = out.at(-1);
    if (l && l.p === r.p && Math.abs(l.y - r.y) < l.h * 0.5 && r.x <= l.x + l.w + 0.01) {
      const x2 = Math.max(l.x + l.w, r.x + r.w), y2 = Math.max(l.y + l.h, r.y + r.h);
      l.x = Math.min(l.x, r.x); l.y = Math.min(l.y, r.y); l.w = x2 - l.x; l.h = y2 - l.y;
    } else out.push({ ...r });
  }
  return out.map(r => ({ p: r.p, x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4) }));
}

function selTools(pane) {
  const tools = pane.el.querySelector('.seltools');
  if (!tools) return;
  const rects = selRects(pane);
  if (!rects?.length) return tools.hidden = true;
  const sel = getSelection(), end = sel.getRangeAt(0).getBoundingClientRect(), wrap = pane.el.querySelector('.pdfwrap').getBoundingClientRect();
  tools.innerHTML = Object.entries(COLORS).map(([k, c]) => `<button class="sw" data-c="${k}" title="Markieren (${k})" style="background:${c}"></button>`).join('')
    + '<button data-c="note" title="Markieren und Notiz schreiben">✎ Notiz</button><button data-c="copy" title="Als Zitat mit Seitenlink kopieren">⧉ Zitat</button>';
  tools.hidden = false;
  tools.style.left = Math.max(6, Math.min(end.left - wrap.left, wrap.width - tools.offsetWidth - 6)) + 'px';
  tools.style.top = Math.min(end.bottom - wrap.top + 8, wrap.height - tools.offsetHeight - 6) + 'px';
  tools.onmousedown = e => e.preventDefault(); // Auswahl behalten
  tools.onclick = e => {
    const c = e.target.closest('button')?.dataset.c;
    if (!c) return;
    const text = sel.toString().replace(/-\s*\n\s*/g, '').replace(/\s+/g, ' ').trim();
    if (c === 'copy') copy(mdLine(pane.pdf.f, { page: rects[0].p, text, note: '' }));
    else addAnn(pane, rects, text, c === 'note' ? 'gelb' : c, c === 'note');
    sel.removeAllRanges(); tools.hidden = true;
  };
}

function addAnn(pane, rects, text, color, edit) {
  const f = pane.pdf.f;
  const a = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), page: rects[0]?.p ?? pane.page ?? 1, rects, text, note: '', color, t: new Date().toISOString() };
  annOf(f).push(a);
  saveAnn(f);
  if (edit) showSide(pane, 'marks', true);
  refreshAnn(f);
  if (edit) focusAnn(pane, a.id);
}

function clickHl(pane, e) {
  if (!getSelection().isCollapsed) return;
  const pg = e.target.closest('.page');
  if (!pg || !pane.pdf) return;
  const b = box(pg), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height, n = +pg.dataset.pageNumber;
  const a = annOf(pane.pdf.f).find(a => a.rects.some(r => r.p === n && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h));
  if (!a) return;
  showSide(pane, 'marks', true);
  focusAnn(pane, a.id);
}

function renderPanel(pane) {
  const p = pane.el.querySelector('.marks');
  if (!p || p.hidden || !pane.pdf) return;
  const list = [...annOf(pane.pdf.f)].sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0));
  p.innerHTML = `<div class="annh"><b>Markierungen (${list.length})</b><button class="icon" data-a="close" title="Schließen">${icon('x')}</button></div>`
    + `<div class="annb"><button data-a="pagenote" title="Notiz ohne Textmarkierung zur aktuellen Seite">+ Notiz zu S. ${pane.page || 1}</button><button data-a="all" title="Alle Markierungen als Markdown-Liste mit Seitenlinks kopieren"${list.length ? '' : ' disabled'}>⧉ Alle als Markdown</button></div>`
    + '<div class="annl">' + (list.map(a => `<div class="ann" data-id="${a.id}">`
      + `<div class="annm"><span class="dot" style="background:${COLORS[a.color]}"></span><a href="#" data-a="go">S. ${a.page}</a><span class="sp"></span>`
      + `<button class="icon" data-a="copy" title="Als Markdown kopieren">⧉</button><button class="icon" data-a="del" title="Löschen">${icon('x')}</button></div>`
      + (a.text ? `<div class="annt" data-a="go" title="Zur Stelle springen">„${esc(a.text)}“</div>` : '<div class="annt muted">Seitennotiz</div>')
      + `<textarea rows="2" placeholder="Notiz …">${esc(a.note)}</textarea></div>`).join('')
      || '<div class="none">Text im PDF markieren, dann eine Farbe oder „✎ Notiz“ wählen.</div>') + '</div>';
}
function focusAnn(pane, id) {
  const el = pane.el.querySelector(`.ann[data-id="${id}"]`);
  if (!el) return;
  pane.el.querySelectorAll('.ann.focus').forEach(x => x.classList.remove('focus'));
  el.classList.add('focus'); el.scrollIntoView({ block: 'nearest' }); el.querySelector('textarea').focus();
}
function panelClick(pane, e) {
  const act = e.target.closest('[data-a]')?.dataset.a;
  if (!act) return;
  e.preventDefault();
  const f = pane.pdf.f, a = annOf(f).find(x => x.id === e.target.closest('.ann')?.dataset.id);
  if (act === 'close') pane.el.querySelector('.marks').hidden = true;
  if (act === 'pagenote') addAnn(pane, [], '', 'gelb', true);
  if (act === 'all') copy(`**${label(f)}**\n\n` + [...annOf(f)].sort((x, y) => x.page - y.page).map(x => mdLine(f, x)).join('\n'));
  if (act === 'copy' && a) copy(mdLine(f, a));
  if (act === 'go' && a) jumpTo(pane, a);
  if (act === 'del' && a && confirm('Diese Markierung samt Notiz löschen?')) { annOf(f).splice(annOf(f).indexOf(a), 1); saveAnn(f); refreshAnn(f); }
}
function jumpTo(pane, a) {
  const { viewer } = pane.pdf, r = a.rects[0], vc = pane.el.querySelector('.vc');
  viewer.currentPageNumber = a.page;
  if (r) { const div = viewer.getPageView(r.p - 1).div; vc.scrollTop = div.offsetTop + r.y * div.clientHeight - vc.clientHeight / 3; }
}

// --- Markdown für die eigenen Notizen ---
// Link relativ zu der Notiz, die gerade in einer Spalte offen ist (so wie in deinen Kapiteldateien)
function relLink(f) {
  const note = panes.map(p => files.find(x => x.path === p.path)).find(x => x?.type === 'md');
  let path = roots[f.root].name + '/' + f.rel;
  if (note && note.root === f.root) {
    const a = note.rel.split('/').slice(0, -1), b = f.rel.split('/');
    while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
    path = '../'.repeat(a.length) + b.join('/');
  } else if (note) path = '../'.repeat(note.rel.split('/').length) + path; // Ordner liegen nebeneinander
  return path.split('/').map(s => s === '..' ? s : encodeURIComponent(s)).join('/');
}
// Seitenzahl = PDF-Seite; bei Büchern/Zeitschriften die gedruckte Seite selbst nachtragen
const mdLine = (f, a) => `- [PDF-S. ${a.page}](${relLink(f)}#page=${a.page}): ` + [a.text && `„${a.text}“`, a.note].filter(Boolean).join(' – ');
const copy = t => navigator.clipboard.writeText(t).then(() => toast('In die Zwischenablage kopiert – in deine Notiz einfügen.'), () => toast('Kopieren nicht möglich.'));
