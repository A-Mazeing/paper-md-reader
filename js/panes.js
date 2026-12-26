'use strict';
// Spalten: Dateien öffnen, Links in Notizen folgen, Notizen anzeigen

// --- Spalten ---
const panes = [];
let active;
function addPane() {
  const el = document.createElement('section');
  el.className = 'pane';
  el.innerHTML = `<div class="ph"><div class="titles" draggable="true" title="Ziehen, um die Spalte zu verschieben"><div class="title">Leere Spalte</div><div class="sub">Datei links wählen</div></div>`
    + `<span class="target" title="Klicks in der Liste öffnen hier">Ziel</span>`
    + `<button class="pg" title="Seite wählen" hidden></button><button class="mini" title="Spalte einklappen (mehr Platz für die anderen)">⇤</button><button class="icon x" title="Spalte schließen">${icon('x')}</button>`
    + `<div class="pt none"></div></div>`
    + `<div class="pb"><div class="empty">${icon('columns')}<b>Leere Spalte</b><p>Datei in der Liste anklicken oder hierher ziehen.</p></div></div>`
    + `<div class="dropov"><span class="o1">Hier öffnen</span><span class="o2">Hierhin verschieben</span></div>`;
  const pane = { el };
  el.addEventListener('mousedown', () => setActive(pane));
  // Einklappen: Spalte wird zur schmalen Leiste, Klick darauf klappt wieder auf
  const fold = on => { el.classList.toggle('min', on); el.querySelector('.mini').title = on ? 'Spalte aufklappen' : 'Spalte einklappen (mehr Platz für die anderen)'; };
  el.querySelector('.mini').onclick = e => { e.stopPropagation(); fold(!el.classList.contains('min')); };
  el.addEventListener('click', () => el.classList.contains('min') && fold(false));
  el.querySelector('.x').onclick = e => {
    e.stopPropagation();
    if (panes.length === 1) return;
    closePdf(pane);
    panes.splice(panes.indexOf(pane), 1); el.remove();
    if (active === pane) setActive(panes[0]);
    renderList();
  };
  el.querySelector('.pg').onclick = () => { const p = prompt('Seite:', pane.page || 1); if (p) openFile(pane, pane.path, { page: +p }); };
  el.querySelector('.pb').addEventListener('click', e => onLink(e, pane));
  $('panes').append(el); panes.push(pane); setActive(pane);
  return pane;
}
function setActive(p) { panes.forEach(x => x.el.classList.toggle('active', x === p)); active = p; }
$('add').onclick = addPane;
// Spalte neben `pane` (oder eine neue), damit Notiz und PDF nebeneinander stehen
function neighbour(pane, fresh) {
  const t = panes[(panes.indexOf(pane) + 1) % panes.length];
  return fresh || t === pane ? addPane() : t;
}

// Links prüfen: fehlende Dateien und Seiten jenseits des PDF-Endes rot markieren.
// Läuft beim Öffnen und erneut, wenn ein Ordner dazukommt (sonst bleiben Links zum zweiten Ordner rot).
function checkLinks(pane) {
  const body = pane.el.querySelector('.pb'), pt = pane.el.querySelector('.pt'), bad = [];
  pt.querySelector('.warn')?.remove();
  for (const a of body.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!isLocal(href)) continue;
    const t = resolve(pane.path, href), pgN = pageOf(href);
    const why = !t ? 'Datei nicht gefunden: ' + linkTarget(href) : t.meta?.pages && pgN > t.meta.pages ? `Seite ${pgN} gibt es nicht (PDF hat ${t.meta.pages} Seiten)` : '';
    a.classList.toggle('bad', !!why);
    if (why) { a.title = why; bad.push(a); } else if (a.title.startsWith('Datei nicht gefunden') || a.title.startsWith('Seite ')) a.title = '';
  }
  if (!bad.length) return;
  const w = document.createElement('span');
  w.className = 'warn'; w.textContent = `⚠ ${bad.length} defekte Link${bad.length === 1 ? '' : 's'}`;
  w.title = 'Klick: zum nächsten springen. Mit der Maus über einen roten Link: Grund anzeigen.';
  let i = 0; w.onclick = () => bad[i++ % bad.length].scrollIntoView({ block: 'center' });
  pt.append(w);
}
// Nach Ordnerwechsel: Links und Zitate aller offenen Notizen neu prüfen
function recheckNotes() {
  for (const p of panes) if (files.find(f => f.path === p.path)?.type === 'md') { checkLinks(p); autoCheck(p); }
}
const linkTarget = href => { try { return decodeURIComponent(href.split('#')[0]); } catch { return href.split('#')[0]; } };

// Pfad relativ zur Notiz auflösen; wenn nicht gefunden, Datei gleichen Namens irgendwo im Ordner.
function resolve(fromPath, href) {
  const from = files.find(f => f.path === fromPath);
  const parts = (from?.rel ?? fromPath).split('/').slice(0, -1);
  for (const seg of linkTarget(href).replace(/\\/g, '/').split('/')) {
    if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg);
  }
  // wie Windows: Groß-/Kleinschreibung egal, Umlaute in beiden Schreibweisen (NFC/NFD)
  const key = s => s.normalize('NFC').toLowerCase(), p = key(parts.join('/')), name = p.split('/').pop();
  return files.find(f => f.root === from?.root && key(f.rel) === p) || files.find(f => key(f.name) === name);
}
const isLocal = href => href && !/^(https?:|mailto:|#)/i.test(href);

async function onLink(e, pane) {
  if (pane.path === CHK || pane.path === TODO) return; // eigene Klicks
  const sg = e.target.closest('.sig[data-key]');
  if (sg) return toggleChk(files.find(f => f.path === pane.path), sg.dataset.key);
  const qb = e.target.closest('.qb');
  if (qb) return quoteBadge(pane, qb);
  const a = e.target.closest('a');
  if (!a || !pane.path) return;
  const href = a.getAttribute('href') || '';
  if (!isLocal(href)) { if (!href.startsWith('#')) a.target = '_blank'; return; }
  e.preventDefault();
  const f = resolve(pane.path, href);
  if (!f) return toast('Datei nicht gefunden: ' + esc(href));
  if (f.type === 'md') return openFile(pane, f.path);
  const target = neighbour(pane, e.ctrlKey || e.metaKey), q = quoteFor(pane, a);
  await openFile(target, f.path, { page: pageOf(href) });
  if (q) showQuote(target, f, q, pageOf(href));
}

async function openFile(pane, path, { page, term, linkTo } = {}) {
  const f = files.find(x => x.path === path);
  if (!f) return;
  pane.path = path; pane.page = page;
  const body = pane.el.querySelector('.pb'), pg = pane.el.querySelector('.pg'), pt = pane.el.querySelector('.pt');
  pane.el.querySelector('.title').innerHTML = `<span class="badge ${f.type}">${f.type.toUpperCase()}</span> ${esc(label(f))}`;
  pane.el.querySelector('.sub').textContent = roots[f.root].name + '/' + f.rel;
  pane.el.querySelector('.ph').title = roots[f.root].name + '/' + f.rel;
  pg.hidden = f.type !== 'pdf';
  pg.textContent = page ? `S. ${page}` : 'Seite …';
  pt.innerHTML = ''; pt.classList.add('none');
  renderList();
  if (f.type === 'pdf') {
    const btn = (text, title, fn, to = pt) => { const b = document.createElement('button'); b.innerHTML = text; b.title = title; b.onclick = fn; to.append(b); };
    const zg = document.createElement('span'); zg.className = 'seg'; pt.append(zg);
    const zoom = k => { const v = pane.pdf?.viewer; if (!v) return; pane.pdf.fit = !k; if (k) v.currentScale = Math.min(4, Math.max(0.3, v.currentScale * k)); else v.currentScaleValue = 'page-width'; };
    btn('−', 'Verkleinern', () => zoom(1 / 1.2), zg);
    btn('↔', 'Seitenbreite', () => zoom(0), zg);
    btn('+', 'Vergrößern', () => zoom(1.2), zg);
    btn(`✎ <span class="annc">${annCount(f)}</span>`, 'Markierungen und Notizen ein-/ausblenden', () => showSide(pane, 'marks'));
    btn('✦', 'Zusammenfassung von Claude ein-/ausblenden', () => showSide(pane, 'sump'));
    btn('', '', () => toggleRead(f));
    Object.assign(pt.lastChild, { className: 'readbtn' }).dataset.path = path;
    paintReadBtn(pt.lastChild, f);
    btn('▶ Lesemodus', 'Geführt lesen: Zusammenfassung → Abstract → Fazit → ganzes Paper', () => readMode(pane));
    btn('↗', 'Im Browser-Viewer öffnen (neuer Tab)', async () => {
      if (!urls.has(path)) urls.set(path, URL.createObjectURL(await f.handle.getFile()));
      window.open(urls.get(path) + '#page=' + (pane.page || 1));
    });
    // Rückverweise: welche Notizen zitieren dieses PDF?
    if (f.refs?.length) {
      const sel = document.createElement('select');
      sel.title = 'Stellen in deinen Notizen, die auf dieses PDF verlinken';
      sel.innerHTML = `<option value="">↩ ${f.refs.length}× zitiert</option>`
        + f.refs.map((r, i) => `<option value="${i}">${esc(r.from.split('/').pop().replace(/\.md$/i, ''))}${r.page ? ' – S. ' + r.page : ''}</option>`).join('');
      sel.onchange = () => { const r = f.refs[sel.value]; sel.value = ''; if (r) openFile(neighbour(pane), r.from, { linkTo: { path, page: r.page } }); };
      pt.append(sel);
    }
    pt.classList.remove('none');
    await openPdf(pane, f, page);
    return;
  }
  closePdf(pane);
  // Notiz rendern; Obsidian-Markierung ==text== als <mark>
  f.text = await (await f.handle.getFile()).text();
  body.innerHTML = '<article class="note">' + marked.parse(f.text.replace(/==([^\n]+?)==/g, '<mark>$1</mark>')) + '</article>';
  body.querySelectorAll('table').forEach(t => t.outerHTML = '<div class="tw">' + t.outerHTML + '</div>');
  markQuotes(body);
  markSigs(f, body);
  body.scrollTop = 0;

  // Gliederung zum Springen
  const heads = [...body.querySelectorAll('h1, h2, h3')];
  if (heads.length > 2) {
    const sel = document.createElement('select');
    sel.title = 'Zu Abschnitt springen';
    sel.innerHTML = '<option value="">☰ Gliederung …</option>' + heads.map((h, i) => `<option value="${i}">${h.tagName === 'H3' ? ' ' : ''}${esc(h.textContent)}</option>`).join('');
    sel.onchange = () => { heads[sel.value]?.scrollIntoView({ block: 'start' }); sel.value = ''; };
    pt.append(sel);
  }
  // Zitat prüfen
  const qb = document.createElement('button');
  qb.textContent = '❝ Markiertes prüfen';
  qb.title = 'Zitat in der Notiz markieren, dann klicken: sucht den Wortlaut im verlinkten PDF und springt zur Fundseite';
  qb.onmousedown = e => e.preventDefault(); // Markierung nicht verlieren
  qb.onclick = () => checkQuote(pane);
  pt.append(qb);
  const qp = document.createElement('button');
  qp.className = 'qpill'; qp.hidden = true;
  let qi = 0;
  qp.onclick = () => { const bad = [...body.querySelectorAll('.qb.page, .qb.part, .qb.miss')]; bad[qi++ % bad.length]?.scrollIntoView({ block: 'center' }); };
  pt.append(qp);
  autoCheck(pane);
  refreshChecklists();
  checkLinks(pane);
  pt.classList.remove('none');

  // Sprungziel: Suchbegriff oder Link auf eine bestimmte PDF-Seite
  let target;
  if (linkTo) target = [...body.querySelectorAll('a[href]')].find(a => isLocal(a.getAttribute('href')) && resolve(path, a.getAttribute('href'))?.path === linkTo.path && pageOf(a.getAttribute('href')) === linkTo.page);
  else if (term) target = markFirst(body, term);
  if (target) { target.classList.add('flash'); target.scrollIntoView({ block: 'center' }); }
}

// erstes Vorkommen eines Begriffs im Text markieren
function markFirst(root, term) {
  const t = norm(term), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const at = norm(n.data).indexOf(t);
    if (at < 0) continue;
    const r = document.createRange(); r.setStart(n, at); r.setEnd(n, Math.min(at + term.length, n.data.length));
    const m = document.createElement('mark'); m.className = 'hit'; r.surroundContents(m);
    return m;
  }
}
