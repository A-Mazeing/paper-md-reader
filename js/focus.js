'use strict';
// Fokusmodus: Dauer/Intervalle, Programm-Sperre über den Windows-Helfer

// --- Fokusmodus ---
// Programm-Sperre über den Windows-Helfer (helper/ im Repo), Musik über Spotify.
const HELPER = 'http://127.0.0.1:47811';
const fset = Object.assign({ min: 50, kind: 'min', until: '', work: 25, brk: 5, rounds: 4, mode: 'block', apps: [], appInfo: {}, playlist: '', shuffle: false, spotifyId: '' }, JSON.parse(localStorage.focus || '{}'));
const saveFset = () => localStorage.focus = JSON.stringify(fset);
const brands = navigator.userAgentData?.brands.map(b => b.brand).join(' ') || navigator.userAgent;
const BROWSER = /Opera|OPR/.test(brands) ? 'opera.exe' : /Edg/.test(brands) ? 'msedge.exe' : /Brave/.test(brands) ? 'brave.exe' : 'chrome.exe';
let focusEnd = +localStorage.focusEnd || 0, focusTimer, openApps = [];
let plan = JSON.parse(localStorage.focusPlan || 'null'); // Intervalle: { work, brk, rounds, round, phase: 'work' | 'break' }

async function helper(path, body) {
  try {
    const r = await fetch(HELPER + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    return r.ok ? await r.json() : null;
  } catch { return null; } // Helfer läuft nicht
}
const helperOn = () => helper('/state', { active: true, mode: fset.mode, apps: fset.apps, browser: BROWSER, music: !!fset.playlist, label: plan ? `Runde ${plan.round}/${plan.rounds}` : 'Fokus', endsAt: focusEnd, overlay: 'br' });

// Programm-Kacheln: laufende Programme + bereits gewählte; Klick wählt an/ab
const HIDDEN_APPS = /^(systemsettings|textinputhost|reader-fokus-helper)\.exe$/;
function renderApps() {
  const all = [...new Map([...fset.apps.map(exe => ({ exe, ...fset.appInfo[exe] })), ...openApps].map(a => [a.exe, a])).values()]
    .filter(a => !HIDDEN_APPS.test(a.exe) && a.exe !== BROWSER);
  const word = fset.mode === 'allow' ? 'erlaubt' : 'gesperrt';
  $('fapps').className = 'appgrid ' + fset.mode;
  $('fapps').innerHTML = all.map(a => {
    const on = fset.apps.includes(a.exe), name = a.name || a.exe.replace(/\.exe$/, '');
    return `<button class="app${on ? ' on' : ''}" data-exe="${esc(a.exe)}" title="${esc(a.exe)}${on ? ' – ' + word : ''}">`
      + (a.icon ? `<img src="${a.icon}" alt="">` : `<span class="ph">${esc(name[0].toUpperCase())}</span>`)
      + `<span class="an">${esc(name)}</span>${on ? `<span class="ab">${word}</span>` : ''}</button>`;
  }).join('') || '<span class="muted small">Keine offenen Programme gefunden – unten per Name hinzufügen.</span>';
  const n = fset.apps.length;
  $('fappsum').textContent = fset.mode === 'allow' ? `Erlaubt: Browser${n ? ' + ' + n : ''}, alles andere wird minimiert.` : n ? `${n} Programm${n === 1 ? '' : 'e'} gesperrt.` : 'Antippen, was gesperrt werden soll.';
}
$('fapps').onclick = e => {
  const exe = e.target.closest('[data-exe]')?.dataset.exe;
  if (!exe) return;
  const i = fset.apps.indexOf(exe);
  if (i < 0) { fset.apps.push(exe); const r = openApps.find(a => a.exe === exe); if (r) fset.appInfo[exe] = { name: r.name, icon: r.icon }; }
  else { fset.apps.splice(i, 1); delete fset.appInfo[exe]; }
  saveFset(); renderApps();
};
const addApp = () => {
  let a = $('fapp').value.trim().toLowerCase();
  if (!a) return;
  if (!a.endsWith('.exe')) a += '.exe';
  if (!fset.apps.includes(a)) fset.apps.push(a);
  $('fapp').value = ''; saveFset(); renderApps();
};
$('faddapp').onclick = addApp;
$('fapp').onkeydown = e => { if (e.key === 'Enter') addApp(); };
$('fmode').onchange = () => { fset.mode = $('fmode').value; saveFset(); renderApps(); };
for (const b of document.querySelectorAll('[data-min]')) b.onclick = () => { $('fmin').value = b.dataset.min; showEnd(); };

// Dauer: feste Minuten, bis zu einer Uhrzeit oder Intervalle (Arbeit/Pause im Wechsel)
const hhmm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtMin = m => (m >= 60 ? Math.floor(m / 60) + ' h ' : '') + (m % 60) + ' min';
const clamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Math.round(+v) || d));
function readDur() {
  fset.min = clamp($('fmin').value, 1, 600, 50); fset.until = $('funtil').value;
  fset.work = clamp($('fwork').value, 5, 180, 25); fset.brk = clamp($('fbrk').value, 1, 60, 5); fset.rounds = clamp($('frounds').value, 1, 12, 4);
}
function durMins() { // [Minuten der ersten Phase, Minuten bis ganz zum Schluss]
  if (fset.kind === 'pomo') return [fset.work, fset.rounds * fset.work + (fset.rounds - 1) * fset.brk];
  if (fset.kind === 'until') {
    if (!fset.until) return [0, 0];
    const [h, m] = fset.until.split(':').map(Number), t = new Date();
    t.setHours(h, m, 0, 0);
    if (t <= Date.now()) t.setDate(t.getDate() + 1);
    const n = Math.max(1, Math.round((t - Date.now()) / 60000));
    return [n, n];
  }
  return [fset.min, fset.min];
}
function showEnd() {
  readDur();
  for (const el of document.querySelectorAll('[data-kind]')) el.hidden = el.dataset.kind !== fset.kind;
  for (const b of $('fkind').children) b.classList.toggle('on', b.dataset.k === fset.kind);
  const [, total] = durMins();
  $('fend').textContent = !total ? 'Uhrzeit wählen.' : `Ende um ${fset.kind === 'until' ? fset.until : hhmm(Date.now() + total * 60000)} Uhr`
    + (fset.kind === 'pomo' ? ` · ${fset.rounds} × ${fset.work} min, dazwischen ${fset.brk} min Pause` : fset.kind === 'until' ? ` · ${fmtMin(total)}` : '');
}
$('fkind').onclick = e => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) { fset.kind = k; saveFset(); showEnd(); } };
for (const id of ['fmin', 'funtil', 'fwork', 'fbrk', 'frounds']) $(id).oninput = showEnd;

// Fokuszeit je Tag (für „heute fokussiert“)
const today = () => new Date().toLocaleDateString('sv');
const flog = () => JSON.parse(localStorage.focusLog || '{}');
function logFocus() {
  const start = +localStorage.focusStart;
  if (!start) return;
  const l = flog(); l[today()] = (l[today()] || 0) + Math.max(0, Math.round((Math.min(Date.now(), focusEnd || Date.now()) - start) / 60000));
  localStorage.focusLog = JSON.stringify(l); localStorage.removeItem('focusStart');
}
const todayText = () => { const m = flog()[today()] || 0; return m ? `Heute schon ${fmtMin(m)} fokussiert.` : ''; };

async function openFocus() {
  $('ai').hidden = $('help').hidden = true;
  $('focus').hidden = false;
  const on = focusEnd > Date.now();
  $('frun').hidden = !on; $('fset').hidden = on;
  $('ftoday').textContent = $('ftoday2').textContent = todayText();
  if (on) { tickFocus(); return refreshPlayer(); }
  $('fmin').value = fset.min; $('funtil').value = fset.until; $('fwork').value = fset.work; $('fbrk').value = fset.brk; $('frounds').value = fset.rounds; $('fshuffle').checked = fset.shuffle;
  showEnd(); $('fmode').value = fset.mode; $('fplaylist').value = fset.playlist; $('fspid').value = fset.spotifyId;
  $('fredirect').textContent = SP_REDIRECT;
  renderApps(); renderSpotify();
  const st = await helper('/status');
  $('fhelper').innerHTML = !st ? '<span class="bad">○</span> Helfer läuft nicht: Die Programm-Sperre braucht ein kleines Windows-Programm. <a href="https://github.com/A-Mazeing/paper-md-reader/tree/main/helper" target="_blank">Anleitung</a>'
    : st.version < 3 ? '<span class="bad">○</span> Alter Helfer: für Icons und richtige Namen <code>install.cmd</code> erneut ausführen.' : '';
  const apps = st ? await helper('/apps') : null;
  openApps = (apps || []).map(a => typeof a === 'string' ? { exe: a } : a); // Helfer v1 liefert nur Namen
  for (const a of openApps) if (fset.apps.includes(a.exe) && a.name) fset.appInfo[a.exe] = { name: a.name, icon: a.icon };
  saveFset();
  renderApps();
}
$('focusbtn').onclick = () => $('focus').hidden ? openFocus() : $('focus').hidden = true;
$('focusx').onclick = () => $('focus').hidden = true;
$('fstart').onclick = async () => {
  readDur();
  const [mins] = durMins();
  if (!mins) return toast('Erst eine Uhrzeit wählen.');
  fset.playlist = $('fplaylist').value.trim(); fset.spotifyId = $('fspid').value.trim(); fset.shuffle = $('fshuffle').checked;
  saveFset();
  plan = fset.kind === 'pomo' ? { work: fset.work, brk: fset.brk, rounds: fset.rounds, round: 1, phase: 'work' } : null;
  localStorage.focusPlan = JSON.stringify(plan);
  focusEnd = Date.now() + mins * 60000;
  localStorage.focusEnd = focusEnd; localStorage.focusStart = Date.now();
  $('focus').hidden = true;
  tickFocus();
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); // für den Hinweis am Ende
  const ok = await helperOn();
  toast(`◎ Fokus bis ${hhmm(focusEnd)} Uhr${plan ? ` (Runde 1/${plan.rounds})` : ''}` + (ok ? ' – Programm-Sperre aktiv.' : fset.apps.length || fset.mode === 'allow' ? ' – <b>ohne</b> Programm-Sperre (Helfer läuft nicht).' : '.'));
  if (fset.playlist) playSpotify();
};
$('fstop').onclick = () => confirm('Fokus jetzt beenden?') && stopFocus(false);
$('fskip').onclick = () => nextPhase();
$('fmore').onclick = () => { focusEnd += 10 * 60000; localStorage.focusEnd = focusEnd; helperOn(); tickFocus(); toast('◎ 10 Minuten verlängert.'); };

function notify(title, body) {
  toast(`◎ <b>${title}</b> – ${body}`, true);
  try { const c = new AudioContext(), o = c.createOscillator(); o.frequency.value = 660; o.connect(c.destination); o.start(); o.stop(c.currentTime + 0.4); } catch { /* ohne Ton */ }
  if (document.hidden && window.Notification?.permission === 'granted') new Notification(title, { body });
}
const music = on => fset.playlist && sp.refresh && spApi('PUT', on ? '/me/player/play' : '/me/player/pause').catch(() => {});
function stopFocus(done) {
  logFocus();
  focusEnd = 0; plan = null; localStorage.removeItem('focusEnd'); localStorage.removeItem('focusPlan');
  clearInterval(focusTimer); tickFocus();
  helper('/state', { active: false });
  music(false);
  $('focus').hidden = true;
  if (done) notify('Fokuszeit vorbei', 'Gönn dir eine Pause! ' + todayText());
  else toast('Fokus beendet. ' + todayText());
}
// Intervalle: Arbeit → Pause → Arbeit …; in der Pause ist nichts gesperrt und die Musik hält an
function nextPhase() {
  if (plan.phase === 'work' && plan.round >= plan.rounds) return stopFocus(true);
  if (plan.phase === 'work') {
    logFocus();
    plan.phase = 'break'; focusEnd = Date.now() + plan.brk * 60000;
    helper('/state', { active: false }); music(false);
    notify('Pause', `Runde ${plan.round}/${plan.rounds} geschafft. ${plan.brk} Minuten Pause bis ${hhmm(focusEnd)} Uhr.`);
  } else {
    plan.round++; plan.phase = 'work'; focusEnd = Date.now() + plan.work * 60000;
    localStorage.focusStart = Date.now();
    helperOn(); music(true);
    notify('Weiter geht’s', `Runde ${plan.round}/${plan.rounds} bis ${hhmm(focusEnd)} Uhr.`);
  }
  localStorage.focusEnd = focusEnd; localStorage.focusPlan = JSON.stringify(plan);
  tickFocus();
}
function tickFocus() {
  clearInterval(focusTimer);
  const b = $('focusbtn'), draw = () => {
    const left = focusEnd - Date.now();
    if (focusEnd && left <= 0) return plan ? nextPhase() : stopFocus(true);
    const brk = plan?.phase === 'break';
    b.classList.toggle('on', !!focusEnd);
    b.lastChild.textContent = focusEnd ? ` ${brk ? 'Pause ' : ''}${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}` : 'Fokus';
    if (!focusEnd) return;
    const m = Math.ceil(left / 60000);
    $('fleft').textContent = `${brk ? 'Pause: noch' : 'Noch'} ${m} Minute${m === 1 ? '' : 'n'}.`;
    const allEnd = plan ? focusEnd + ((plan.rounds - plan.round) * (plan.work + plan.brk) - (brk ? plan.brk : 0)) * 60000 : focusEnd;
    $('fphase').textContent = (plan ? `Runde ${plan.round}/${plan.rounds} · ` : '') + `fertig um ${hhmm(allEnd)} Uhr`;
    $('fskip').hidden = !brk;
    if (!$('focus').hidden && Date.now() - lastPlayer > 8000) refreshPlayer();
  };
  draw();
  if (focusEnd) focusTimer = setInterval(draw, 1000);
}
