'use strict';
// Zitate: Volltextsuche im PDF, markiertes Zitat prüfen, Auto-Prüfung

// --- Zitat prüfen ---
const fullTexts = new Map(); // PDF-Pfad -> {s: normalisierter Volltext, starts: Seitenanfänge}
const qn = s => norm(s).replace(/-\s+/g, '').replace(/[^a-z0-9ß]+/g, ' ').trim();
function fullText(f, quiet) {
  if (!fullTexts.has(f.path)) fullTexts.set(f.path, readText(f, quiet).catch(e => { fullTexts.delete(f.path); throw e; }));
  return fullTexts.get(f.path);
}
async function readText(f, quiet) {
  const doc = await (await getPdfjs()).getDocument({ data: new Uint8Array(await (await f.handle.getFile()).arrayBuffer()) }).promise;
  let s = '', ns = ''; const starts = [], nstarts = [];
  for (let p = 1; p <= doc.numPages; p++) {
    if (!quiet && p % 10 === 1) toast(`Lese ${esc(label(f))} … Seite ${p} / ${doc.numPages}`, true);
    starts.push(s.length); nstarts.push(ns.length);
    const t = qn((await (await doc.getPage(p)).getTextContent()).items.map(it => it.str).join(' '));
    s += t + ' '; ns += t.replace(/ /g, '');
  }
  doc.destroy();
  return { s, starts, ns, nstarts };
}
async function checkQuote(pane) {
  const sel = getSelection(), txt = sel.toString().trim();
  const body = pane.el.querySelector('.pb');
  if (txt.length < 10 || !body.contains(sel.anchorNode)) return toast('Erst ein Zitat in der Notiz markieren (ein paar Wörter reichen), dann auf „❝ Markiertes prüfen“ klicken.');
  // Welches PDF? Link im selben Absatz/Listenpunkt, sonst der letzte PDF-Link davor, sonst ein offenes PDF
  const node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
  const links = el => [...(el?.querySelectorAll('a[href]') || [])].filter(a => resolve(pane.path, a.getAttribute('href'))?.type === 'pdf');
  let a = links(node.closest('li, p, td, blockquote'))[0];
  let pdf = a && resolve(pane.path, a.getAttribute('href'));
  if (!pdf) {
    a = links(body).filter(x => x.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    pdf = a && resolve(pane.path, a.getAttribute('href'));
  }
  pdf ??= files.find(f => f.type === 'pdf' && panes.some(p => p !== pane && p.path === f.path));
  if (!pdf) return toast('Kein PDF gefunden: Link im selben Absatz setzen oder das PDF in einer Spalte öffnen.');
  const linkPage = a && resolve(pane.path, a.getAttribute('href')) === pdf ? pageOf(a.getAttribute('href')) : null;

  const target = panes.find(p => p !== pane && p.path === pdf.path) || neighbour(pane);
  await openFile(target, pdf.path, { page: linkPage || undefined });
  showQuote(target, pdf, txt, linkPage, true);
}

// --- Zitate: im PDF zeigen und automatisch prüfen ---
// Zitate in der Notiz = Text in „…“, “…” oder "…" mit mindestens 4 Wörtern; zugehöriges PDF = Link im selben Absatz/Listenpunkt.
const QUOTE_RE = /„([^“„\n]{12,}?)“|“([^”“\n]{12,}?)”|"([^"\n]{12,}?)"/g;
const ELLIPSIS = /\[…\]|\[\.\.\.\]|…|\.\.\./;
const needleOf = t => t.split(ELLIPSIS).map(qn).filter(Boolean).sort((x, y) => y.length - x.length)[0] || '';
function markQuotes(body) {
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('code, pre, a, .q') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = [];
  for (let n; (n = w.nextNode());) nodes.push(n);
  for (const n of nodes) {
    const parts = [];
    for (const m of n.data.matchAll(QUOTE_RE)) {
      const t = m[1] || m[2] || m[3];
      if (needleOf(t).split(' ').length >= 4 && !/\.pdf$/i.test(t.trim())) parts.push([m.index, m.index + m[0].length, t]);
    }
    if (!parts.length) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const [a, b, t] of parts) {
      frag.append(n.data.slice(last, a));
      const q = document.createElement('span');
      q.className = 'q'; q.dataset.q = t; q.textContent = n.data.slice(a, b);
      frag.append(q); last = b;
    }
    frag.append(n.data.slice(last));
    n.replaceWith(frag);
  }
}
const pdfLinks = (pane, root) => [...root.querySelectorAll('a[href]')].filter(a => isLocal(a.getAttribute('href')) && /\.pdf(#|$)/i.test(a.getAttribute('href')));
const isBefore = (x, q) => x.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING;
// PDF-Link zu einem Zitat: letzter Link davor im selben Block, sonst erster im Block, sonst letzter davor in der Notiz
function linkFor(pane, q) {
  const body = pane.el.querySelector('.pb'), inBlock = pdfLinks(pane, q.closest('li, p, td, blockquote') || body);
  return inBlock.filter(a => isBefore(a, q)).pop() || inBlock[0] || pdfLinks(pane, body).filter(a => isBefore(a, q)).pop();
}
// Zitat zu einem angeklickten Link
function quoteFor(pane, a) {
  const block = a.closest('li, p, td, blockquote');
  return block && [...block.querySelectorAll('.q')].find(q => linkFor(pane, q) === a)?.dataset.q;
}

// Wo steht der Wortlaut im PDF? Bevorzugt die Seite, auf die der Link zeigt.
async function locate(pdf, txt, linkPage, quiet) {
  const needle = needleOf(txt);
  if (!needle) return null;
  const { ns: s, nstarts: starts } = await fullText(pdf, quiet);
  const pageAt = i => starts.findLastIndex(x => x <= i) + 1;
  const all = n => { const r = []; n = n.replace(/ /g, ''); for (let i = s.indexOf(n); i >= 0 && r.length < 50; i = s.indexOf(n, i + 1)) r.push(i); return r; };
  let hits = all(needle), partial = false;
  if (!hits.length) {
    const w = needle.split(' ');
    for (const part of [w.slice(0, 7), w.slice(-7)]) if (part.length >= 4 && (hits = all(part.join(' '))).length) { partial = true; break; }
  }
  if (!hits.length) return { found: false };
  const pages = [...new Set(hits.map(pageAt))];
  return { found: true, partial, page: linkPage && pages.includes(linkPage) ? linkPage : pages[0], pages };
}

// Wortlaut im Textlayer einer Seite gelb hinterlegen; false, wenn er dort nicht steht
async function flashPhrase(pane, page, txt) {
  const needle = needleOf(txt).replace(/ /g, ''), want = needle.slice(0, 60);
  for (let i = 0; i < 30; i++) {
    const pv = pane.pdf?.viewer.getPageView(page - 1);
    const spans = [...(pv?.div.querySelectorAll('.textLayer span') || [])].filter(s => !s.children.length);
    if (spans.length) {
      // ohne Leerzeichen vergleichen: so stören Silbentrennung und Zeilenumbrüche nicht
      let joined = ''; const at = [];
      for (const s of spans) { const t = qn(s.textContent).replace(/ /g, ''); if (t) { at.push([joined.length, joined.length + t.length, s]); joined += t; } }
      const idx = joined.indexOf(want);
      if (idx < 0) return false;
      const hit = at.filter(([a, b]) => b > idx && a < idx + needle.length).map(x => x[2]);
      pane.el.querySelectorAll('.flashspan').forEach(x => x.classList.remove('flashspan'));
      hit.forEach(s => s.classList.add('flashspan'));
      hit[0]?.scrollIntoView({ block: 'center' });
      setTimeout(() => hit.forEach(s => s.classList.remove('flashspan')), 8000);
      return true;
    }
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}
// PDF ist offen: Zitat auf der Link-Seite zeigen, sonst die richtige Seite suchen. loud = auch Erfolg melden.
async function showQuote(pane, f, txt, page, loud) {
  for (let i = 0; i < 40 && !pane.pdf?.viewer.pagesCount; i++) await new Promise(r => setTimeout(r, 200));
  if (!pane.pdf) return;
  if (page && await flashPhrase(pane, page, txt)) return loud && toast(`✓ Wortlaut auf PDF-S. <b>${page}</b> gefunden – Link stimmt.`);
  const r = await locate(f, txt, page, !loud);
  if (!r?.found) return toast(`✗ Zitat steht nicht wörtlich in „${esc(label(f))}“` + (page ? ` (Link: S. ${page})` : '') + '.<br><small>Übersetzt, sinngemäß, Tippfehler oder gescanntes PDF ohne Text?</small>');
  if (page && r.page !== page) toast(`⚠ Das Zitat steht auf PDF-S. <b>${r.page}</b>, dein Link zeigt auf S. ${page}.`);
  else if (r.partial) toast(`≈ Nur teilweise gefunden (PDF-S. ${r.page}) – Wortlaut genau vergleichen.`);
  else if (loud) toast(`✓ Wortlaut gefunden auf PDF-S. <b>${r.page}</b>.`);
  pane.pdf.viewer.currentPageNumber = r.page;
  flashPhrase(pane, r.page, txt);
}

// Auto-Prüfung: alle Zitate einer Notiz gegen ihre PDFs, mit Marker hinter jedem Zitat
const QST = {
  ok: ['✓', 'Wörtlich gefunden'], page: ['S.≠', 'Andere Seite als im Link'], part: ['≈', 'Nur teilweise gefunden'],
  miss: ['✗', 'Nicht gefunden'], trans: ['Ü?', 'Nicht wörtlich – übersetzt/sinngemäß?'], none: ['?', 'Kein PDF zum Prüfen'],
};
const looksGerman = t => /[äöüß]|\b(und|der|die|das|nicht|ist|wird|eine?|sind|werden|wer|wie|was|wonach|nach|mit|auf|sich|auch|noch|nur|wenn|dass)\b/i.test(t);
async function autoCheck(pane) {
  const path = pane.path, body = pane.el.querySelector('.pb'), pill = pane.el.querySelector('.qpill');
  const qs = [...body.querySelectorAll('.q')];
  if (!pill) return;
  pill.hidden = !qs.length;
  if (!qs.length) return;
  const n = {};
  for (const [i, q] of qs.entries()) {
    if (pane.path !== path || !body.contains(q)) return; // inzwischen andere Datei
    pill.textContent = `❝ prüfe ${i + 1}/${qs.length} …`;
    const a = linkFor(pane, q), pdf = a && resolve(path, a.getAttribute('href')), lp = a && pageOf(a.getAttribute('href'));
    const { st, tip, page } = await judge(pdf, q.dataset.q, lp, !!a);
    q.nextElementSibling?.classList.contains('qb') && q.nextElementSibling.remove();
    q.insertAdjacentHTML('afterend', `<button class="qb ${st}" title="${esc(tip)}${pdf ? ' Klick: im PDF zeigen.' : ''}">${QST[st][0]}</button>`);
    Object.assign(q.nextElementSibling.dataset, { pdf: pdf?.path || '', page, link: lp || '' });
    n[st] = (n[st] || 0) + 1;
  }
  const bad = (n.page || 0) + (n.part || 0) + (n.miss || 0);
  pill.innerHTML = `❝ ${n.ok || 0} ✓` + (bad ? ` · <b>${bad} prüfen</b>` : '') + (n.trans ? ` · ${n.trans} Ü?` : '') + (n.none ? ` · ${n.none} ?` : '');
  pill.className = 'qpill ' + (bad ? 'warn' : 'okp');
  pill.title = Object.entries(n).map(([k, v]) => `${v}× ${QST[k][1]}`).join('\n') + (bad ? '\nKlick: zum nächsten Problem springen' : '');
}
// Ein Zitat gegen sein PDF prüfen: { st: Schlüssel aus QST, tip: Erklärung, page: Fundseite }
async function judge(pdf, txt, lp, hadLink) {
  if (!pdf) return { st: 'none', tip: hadLink ? 'Das verlinkte PDF liegt nicht im geöffneten Ordner.' : 'Kein PDF-Link in der Nähe.', page: lp || '' };
  const r = await locate(pdf, txt, lp, true).catch(() => null);
  if (!r) return { st: 'none', tip: 'PDF nicht lesbar.', page: lp || '' };
  if (!r.found) return looksGerman(txt) ? { st: 'trans', tip: 'Nicht wörtlich im PDF – übersetzt oder sinngemäß?', page: lp || '' } : { st: 'miss', tip: 'Wortlaut nicht im PDF gefunden.', page: lp || '' };
  if (lp && r.page !== lp) return { st: 'page', tip: `Steht auf PDF-S. ${r.page}, dein Link zeigt auf S. ${lp}.`, page: r.page };
  if (r.partial) return { st: 'part', tip: `Nur Anfang oder Ende gefunden (PDF-S. ${r.page}).`, page: r.page };
  return { st: 'ok', tip: `Wörtlich auf PDF-S. ${r.page}${lp ? ' – Link stimmt' : ''}.`, page: r.page };
}
// Marker anklicken: PDF daneben öffnen, Zitat markieren
async function quoteBadge(pane, b) {
  if (!b.dataset.pdf) return toast(b.title);
  const q = b.previousElementSibling, target = panes.find(p => p !== pane && p.path === b.dataset.pdf) || neighbour(pane);
  await openFile(target, b.dataset.pdf, { page: +b.dataset.page || undefined });
  showQuote(target, files.find(f => f.path === b.dataset.pdf), q.dataset.q, +b.dataset.link || null, true);
}
