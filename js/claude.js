'use strict';
// Claude: Zusammenfassung per API-Key und geführter Lesemodus

// --- Claude: Zusammenfassung und Lesemodus ---
// Der API-Key bleibt in diesem Browser (localStorage) und geht nur an api.anthropic.com.
const AI_MODEL = 'claude-sonnet-5-5';
let anthropicP;
const getAnthropic = () => anthropicP ??= import('https://esm.sh/@anthropic-ai/sdk@1.21.0').then(m => m.default);
const aiClient = async () => new (await getAnthropic())({ apiKey: localStorage.claudeKey, dangerouslyAllowBrowser: true });
const sumOf = f => roots[f.root]?.sum?.[f.rel];
const running = new Map(); // PDF-Pfad -> Fortschrittstext, solange Claude liest

const SECTION = {
  type: 'object', additionalProperties: false, required: ['page', 'heading', 'first_words'],
  properties: { page: { type: 'integer' }, heading: { type: 'string' }, first_words: { type: 'string' } },
};
const SUM_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'summary', 'abstract', 'conclusion'],
  properties: { title: { type: 'string' }, summary: { type: 'string' }, abstract: SECTION, conclusion: SECTION },
};
const SUM_SYSTEM = `Du bereitest wissenschaftliche Paper zum Lesen vor. Wer liest, schreibt eine Staatsexamensarbeit und liest so: erst deine Zusammenfassung, dann das Abstract, dann das Fazit, dann das ganze Paper. Schreib auf Deutsch, auch bei englischen Papern. Erfinde nichts; was nicht im Paper steht, lässt du weg.

title: Titel des Papers wie im PDF.
summary: Markdown, 250–400 Wörter, genau diese Abschnitte als fette Zeilen:
**Worum geht es?** 2–3 Sätze.
**Forschungsfrage & Methode** Design, Stichprobe, Kontext.
**Zentrale Ergebnisse** Stichpunkte, jeweils mit Seite in Klammern, z. B. (S. 6).
**Grenzen**
**Leitfragen fürs Lesen** 2–3 Fragen, mit denen man das ganze Paper liest.
Seitenangaben sind immer Seiten der PDF-Datei (erste Seite der Datei = 1), nicht die gedruckten Seitenzahlen.

abstract und conclusion: wo der Abschnitt im PDF steht. page = PDF-Seite, heading = Überschrift wörtlich wie im PDF, first_words = die ersten 8–12 Wörter des Abschnitts wörtlich. Fehlt ein Abschnitt mit genau diesem Namen, nimm den passendsten (z. B. Summary, Discussion, Fazit). page = 0 nur, wenn es nichts Passendes gibt.`;

const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

async function summarize(f) {
  if (!localStorage.claudeKey) return openAi('Für Zusammenfassungen zuerst deinen Claude-API-Key eintragen.');
  if (running.has(f.path)) return;
  const file = await f.handle.getFile();
  if (file.size > 30e6) return toast('Das PDF ist zu groß für Claude (max. ca. 30 MB / 600 Seiten).');
  const show = t => { running.set(f.path, t); for (const p of panes) if (p.pdf?.f === f) renderSum(p); };
  show('Claude liest das Paper …');
  let Anthropic;
  try {
    Anthropic = await getAnthropic();
    const client = await aiClient();
    const stream = client.beta.messages.stream({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // bei einer Ablehnung übernimmt automatisch ein passendes anderes Modell
      system: SUM_SYSTEM,
      output_config: { format: { type: 'json_schema', schema: SUM_SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await b64(file) } },
        { type: 'text', text: 'Bereite dieses Paper vor.' },
      ] }],
    });
    let n = 0;
    stream.on('text', t => { n += t.length; show(`Claude schreibt … ${n} Zeichen`); });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('Claude hat die Anfrage abgelehnt.');
    if (msg.stop_reason === 'max_tokens') throw new Error('Antwort abgeschnitten – bitte nochmal versuchen.');
    const r = JSON.parse(msg.content.filter(b => b.type === 'text').map(b => b.text).join(''));
    roots[f.root].sum[f.rel] = { ...r, model: msg.model, t: new Date().toISOString() };
    saveStore(f.root, 'sum');
    f.hay = null;
    running.delete(f.path);
    toast('✦ Zusammenfassung fertig: ' + esc(r.title));
  } catch (e) {
    running.delete(f.path);
    const why = !Anthropic ? 'Claude-Bibliothek nicht ladbar (offline?).'
      : e instanceof Anthropic.AuthenticationError ? 'API-Key ungültig.'
      : e instanceof Anthropic.PermissionDeniedError ? 'Der Key darf dieses Modell nicht nutzen.'
      : e instanceof Anthropic.RateLimitError ? 'Zu viele Anfragen – kurz warten.'
      : e instanceof Anthropic.BadRequestError && /credit|balance/i.test(e.message) ? 'Kein Guthaben mehr auf dem API-Konto.'
      : e instanceof Anthropic.APIConnectionError ? 'Keine Verbindung zu Claude.'
      : e.message;
    toast('✦ Zusammenfassung fehlgeschlagen: ' + esc(why));
  }
  for (const p of panes) if (p.pdf?.f === f) renderSum(p);
  renderList();
}

// "(S. 6)" in der Zusammenfassung -> Sprung zur PDF-Seite
function renderSum(pane) {
  const p = pane.el.querySelector('.sump');
  if (!p || p.hidden || !pane.pdf) return;
  const f = pane.pdf.f, s = sumOf(f), busy = running.get(f.path);
  const body = busy ? `<div class="none"><span class="spin"></span> ${esc(busy)}</div>`
    : s ? marked.parse(s.summary).replace(/\bS\.\s?(\d+)/g, '<a href="#" data-page="$1">S. $1</a>')
      + `<p class="muted small">${esc(s.model)} · ${new Date(s.t).toLocaleDateString('de')} · <a href="#" data-a="copy">kopieren</a> · <a href="#" data-a="redo">neu erstellen</a></p>`
    : `<div class="none">Noch keine Zusammenfassung.<br><br><button class="primary" data-a="make">✦ Mit Claude erstellen</button><br><small>Claude Sonnet 5.5 liest das ganze PDF. Kostet grob 10–20 Cent je Paper.</small></div>`;
  p.innerHTML = `<div class="annh"><b>✦ Zusammenfassung</b><button class="icon" data-a="close" title="Schließen">${icon('x')}</button></div><div class="annl sumb">${body}</div>`;
}
function sumClick(pane, e) {
  const t = e.target.closest('[data-a], [data-page]');
  if (!t) return;
  e.preventDefault();
  const f = pane.pdf.f, a = t.dataset.a;
  if (t.dataset.page) pane.pdf.viewer.currentPageNumber = +t.dataset.page;
  if (a === 'close') pane.el.querySelector('.sump').hidden = true;
  if (a === 'make' || (a === 'redo' && confirm('Zusammenfassung neu erstellen? Das kostet erneut Guthaben.'))) summarize(f);
  if (a === 'copy') copy(`**${sumOf(f).title}** ([PDF](${relLink(f)}))\n\n${sumOf(f).summary}`);
}
function showSide(pane, cls, on) {
  for (const s of pane.el.querySelectorAll('.annp')) s.hidden = !(on ?? s.hidden) || !s.classList.contains(cls);
  renderPanel(pane); renderSum(pane);
}

// Lesemodus: 1 Zusammenfassung -> 2 Abstract -> 3 Fazit -> 4 ganzes Paper
const STEPS = ['Zusammenfassung', 'Abstract', 'Fazit', 'Ganzes Paper'];
const rmKey = f => 'rm|' + roots[f.root].name + '/' + f.rel;
function readMode(pane, step) {
  const f = pane.pdf?.f, bar = pane.el.querySelector('.rmbar');
  if (!f || !bar) return;
  step = Math.max(0, Math.min(3, step ?? +(localStorage[rmKey(f)] || 0)));
  if (speaking?.pane === pane) stopSpeak();
  localStorage[rmKey(f)] = step;
  bar.hidden = false;
  bar.innerHTML = '<b>Lesemodus</b>'
    + `<button class="tts" title="${step ? 'PDF ab der aktuellen Seite vorlesen' : 'Zusammenfassung vorlesen'} (nochmal klicken = Stopp)">🔊</button>`
    + `<select class="ttsl" title="Sprache der Vorlesestimme">${[['auto', 'Auto'], ['de', 'DE'], ['en', 'EN']].map(([v, t]) => `<option value="${v}"${(localStorage.ttsLang || 'auto') === v ? ' selected' : ''}>${t}</option>`).join('')}</select>`
    + STEPS.map((s, i) => `<button data-s="${i}" title="${s}" class="${i === step ? 'on' : i < step ? 'done' : ''}">${i < step ? '✓' : i + 1}${i === step ? ' ' + s : ''}</button>`).join('<span class="arr">›</span>')
    + `<span class="sp"></span>${step < 3 ? `<button class="primary" data-s="${step + 1}" title="Weiter: ${STEPS[step + 1]}">Weiter →</button>` : ''}<button class="icon" data-s="x" title="Lesemodus schließen">${icon('x')}</button>`;
  bar.onclick = e => {
    if (e.target.closest('.tts')) return speak(pane, step, e.target.closest('.tts'));
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'x') { bar.hidden = true; if (speaking?.pane === pane) stopSpeak(); } else if (s) readMode(pane, +s);
  };
  bar.querySelector('.ttsl').onchange = e => localStorage.ttsLang = e.target.value;
  if (step === 0) { showSide(pane, 'sump', true); if (!sumOf(f) && !running.has(f.path)) summarize(f); return; }
  showSide(pane, 'sump', false);
  if (step === 3) { pane.pdf.viewer.currentPageNumber = 1; return toast('Jetzt das ganze Paper lesen – Wichtiges markieren und mit ✎ kommentieren.'); }
  goSection(pane, step === 1 ? 'abstract' : 'conclusion');
}
// Vorlesen: Sprachausgabe des Browsers (unter Windows die installierten Stimmen, in Edge zusätzlich die „Natural“-Stimmen).
// Schritt 1 liest die Zusammenfassung, sonst das PDF ab der aktuellen Seite; das PDF blättert mit.
let speaking = null;
const isDe = t => (t.match(/\b(und|der|die|das|nicht|ist|eine?|mit|auf|sich|dass|werden|wird|für)\b/gi) || []).length
  > (t.match(/\b(the|and|of|is|are|with|that|this|for|to|in)\b/gi) || []).length;
function voiceFor(lang) {
  const vs = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith(lang));
  return vs.find(v => /natural|online/i.test(v.name)) || vs.find(v => /google/i.test(v.name)) || vs.find(v => v.localService) || vs[0];
}
function stopSpeak() {
  if (!speaking) return;
  speaking.stop = true; speechSynthesis.cancel();
  speaking.btn.textContent = '🔊'; speaking = null;
}
async function speak(pane, step, btn) {
  const again = speaking?.pane === pane;
  stopSpeak(); if (again) return; // zweiter Klick = Stopp
  if (!window.speechSynthesis) return toast('Dieser Browser hat keine Sprachausgabe.');
  if (!speechSynthesis.getVoices().length) await new Promise(r => { speechSynthesis.onvoiceschanged = r; setTimeout(r, 1500); });
  const me = speaking = { pane, btn };
  btn.textContent = '■';
  // kurze Stücke: lange Äußerungen bricht Chrome nach ~15 s ab
  const say = (text, lang) => new Promise(res => {
    const u = me.u = new SpeechSynthesisUtterance(text), v = voiceFor(lang);
    if (!v) { toast(`Keine ${lang === 'de' ? 'deutsche' : 'englische'} Stimme installiert – Windows-Einstellungen › Zeit und Sprache › Sprache › Sprachpaket mit Sprachausgabe hinzufügen.`); me.stop = true; return res(); }
    u.voice = v; u.lang = v.lang; u.onend = u.onerror = res;
    speechSynthesis.speak(u);
  });
  // Sprache je Seite bzw. Zusammenfassung bestimmen, nicht je Satz (kurze Sätze würden sonst springen)
  const read = async text => {
    const lang = localStorage.ttsLang && localStorage.ttsLang !== 'auto' ? localStorage.ttsLang : isDe(text) ? 'de' : 'en';
    // nur vor Leerzeichen trennen: „e.g.“ oder „uni.edu“ bleiben ganz
    for (const s of text.split(/(?<=[.!?;:])\s+/)) { if (me.stop) return; if (s.trim().length > 1) await say(s, lang); }
  };
  if (step === 0) {
    const s = sumOf(pane.pdf.f)?.summary;
    if (!s) { stopSpeak(); return toast('Noch keine Zusammenfassung – erst erstellen lassen.'); }
    await read(s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*#_>`]/g, ''));
  } else {
    const { doc, viewer } = pane.pdf;
    for (let p = viewer.currentPageNumber; p <= doc.numPages && !me.stop; p++) {
      if (p !== viewer.currentPageNumber) viewer.currentPageNumber = p;
      const items = (await (await doc.getPage(p)).getTextContent()).items;
      // Silbentrennung am Zeilenende zusammenfügen
      await read(items.map(it => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/-\n(?=\p{Ll})/gu, '').replace(/\s+/g, ' '));
    }
  }
  if (speaking === me) stopSpeak();
}
async function goSection(pane, which) {
  const f = pane.pdf.f;
  let s = sumOf(f)?.[which];
  if (!s?.page) { // ohne Zusammenfassung: Überschrift im Text suchen
    const { s: txt, starts } = await fullText(f);
    const re = which === 'abstract' ? /\b(abstract|zusammenfassung|kurzfassung)\b/ : /\b(conclusions?|concluding remarks|fazit|schlussfolgerung\w*|discussion)\b/g;
    const at = which === 'abstract' ? txt.search(re) : [...txt.matchAll(re)].at(-1)?.index ?? -1;
    if (at < 0) return toast(`${which === 'abstract' ? 'Abstract' : 'Fazit'} nicht gefunden – bitte selbst blättern.`);
    s = { page: starts.findLastIndex(x => x <= at) + 1, heading: txt.slice(at).split(' ')[0] };
  }
  const viewer = pane.pdf.viewer;
  viewer.currentPageNumber = s.page;
  // Überschrift im Textlayer markieren, sobald die Seite gezeichnet ist
  const want = [qn(s.heading), qn(s.first_words || '').split(' ').slice(0, 4).join(' ')].filter(x => x.length > 2);
  for (let i = 0; i < 20; i++) {
    const spans = [...(viewer.getPageView(s.page - 1)?.div.querySelectorAll('.textLayer span') || [])];
    const hit = want.map(w => spans.find(sp => qn(sp.textContent).startsWith(w.slice(0, 30)) || (w.length < 30 && qn(sp.textContent) === w))).find(Boolean);
    if (hit) { hit.scrollIntoView({ block: 'start' }); pane.el.querySelector('.vc').scrollTop -= 40; hit.classList.add('flashspan'); setTimeout(() => hit.classList.remove('flashspan'), 4000); return; }
    await new Promise(r => setTimeout(r, 250));
  }
}

// Key-Dialog
function openAi(msg) {
  $('focus').hidden = $('help').hidden = true;
  $('aimsg').textContent = msg || '';
  $('aikey').value = '';
  $('aikey').placeholder = localStorage.claudeKey ? 'gespeichert: …' + localStorage.claudeKey.slice(-4) : 'sk-ant-…';
  $('ai').hidden = false;
}
$('aibtn').onclick = () => $('ai').hidden ? openAi() : $('ai').hidden = true;
$('aix').onclick = () => $('ai').hidden = true;
$('aisave').onclick = async () => {
  const k = $('aikey').value.trim();
  if (k) localStorage.claudeKey = k;
  if (!localStorage.claudeKey) return $('aimsg').textContent = 'Bitte einen Key einfügen.';
  $('aimsg').textContent = 'Prüfe Key …';
  try {
    await (await aiClient()).models.retrieve(AI_MODEL); // kostenlos
    $('aimsg').textContent = '✓ Key funktioniert. Zusammenfassungen: Knopf ✦ in der PDF-Spalte.';
    aiLabel();
  } catch (e) {
    $('aimsg').textContent = '✗ ' + (e.status === 401 ? 'Key ungültig.' : e.message);
  }
};
$('aidel').onclick = () => { localStorage.removeItem('claudeKey'); $('aimsg').textContent = 'Key entfernt.'; aiLabel(); };
const aiLabel = () => $('aibtn').classList.toggle('ok', !!localStorage.claudeKey);
aiLabel();
