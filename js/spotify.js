'use strict';
// Spotify: Anmeldung (PKCE), Playlist-Auswahl, Abspielen, Mini-Player

// Spotify: mit Client-ID (eigene App auf developer.spotify.com) startet die Playlist direkt (Spotify Premium nötig),
// sonst öffnet sich nur die Playlist in der Spotify-App.
const SP_REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
const SP_SCOPE = 'user-modify-playback-state user-read-playback-state playlist-read-private playlist-read-collaborative';
let sp = JSON.parse(localStorage.spotify || '{}'), playlists = null, lastPlayer = 0;
const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const plId = link => link.match(/playlist[/:]([A-Za-z0-9]+)/)?.[1];

async function renderSpotify() {
  const connected = !!sp.refresh, canList = connected && (sp.scope || '').includes('playlist-read-private');
  $('fspstate').innerHTML = connected ? '✓ verbunden · <a href="#" id="fspout">trennen</a>' : '';
  $('fspout')?.addEventListener('click', e => { e.preventDefault(); sp = {}; playlists = null; localStorage.removeItem('spotify'); renderSpotify(); });
  $('fspsetup').open = !connected && !!fset.spotifyId;
  $('fspsetup').hidden = connected;
  const g = $('fpl');
  if (!connected) return g.innerHTML = '';
  if (!canList) return g.innerHTML = '<span class="small">Für die Playlist-Auswahl Spotify einmal <a href="#" id="fspre">neu verbinden</a>.</span>', $('fspre').onclick = e => { e.preventDefault(); spConnect(); };
  if (!playlists) {
    g.innerHTML = '<span class="small muted"><span class="spin"></span> Lade deine Playlists …</span>';
    try {
      playlists = [];
      for (let url = '/me/playlists?limit=50'; url && playlists.length < 200;) {
        const j = await (await spApi('GET', url)).json();
        playlists.push(...(j.items || []).filter(Boolean));
        url = j.next?.replace('https://api.spotify.com/v1', '');
      }
    } catch (e) { playlists = null; return g.innerHTML = `<span class="small bad">${esc(e.message)}</span>`; }
  }
  const cur = plId(fset.playlist);
  $('fplq').hidden = playlists.length <= 12;
  g.innerHTML = [...playlists].sort((x, y) => (y.id === cur) - (x.id === cur)).map(p => `<button class="pl${p.id === cur ? ' on' : ''}" data-url="${esc(p.external_urls.spotify)}" title="${esc(p.name)}">`
    + (p.images?.length ? `<img src="${esc(p.images.at(-1).url)}" alt="" loading="lazy">` : '<span class="ph">♫</span>')
    + `<span class="an">${esc(p.name)}</span></button>`).join('') || '<span class="small muted">Keine Playlists gefunden.</span>';
}
$('fpl').onclick = e => {
  const url = e.target.closest('[data-url]')?.dataset.url;
  if (!url) return;
  fset.playlist = fset.playlist === url ? '' : url; // nochmal antippen = keine Musik
  $('fplaylist').value = fset.playlist; saveFset(); renderSpotify();
};
$('fplq').oninput = () => { const q = norm($('fplq').value); for (const b of $('fpl').children) b.hidden = !norm(b.title || '').includes(q); };
$('fcopyredir').onclick = () => navigator.clipboard.writeText(SP_REDIRECT).then(() => toast('Adresse kopiert.'));
$('fplaylist').onchange = () => { fset.playlist = $('fplaylist').value.trim(); saveFset(); renderSpotify(); };

async function spConnect() {
  fset.spotifyId = $('fspid').value.trim() || fset.spotifyId; fset.playlist = $('fplaylist').value.trim(); saveFset();
  if (!/^[0-9a-f]{32}$/i.test(fset.spotifyId)) { $('fspsetup').hidden = false; $('fspsetup').open = true; return toast('Die Client-ID hat 32 Zeichen (Ziffern und a–f). Du findest sie im Spotify-Dashboard unter Settings.'); }
  const verifier = rnd(64), state = rnd(16);
  const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  sessionStorage.spVerifier = verifier; sessionStorage.spState = state;
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: fset.spotifyId, response_type: 'code', redirect_uri: SP_REDIRECT, state,
    code_challenge_method: 'S256', code_challenge: challenge, scope: SP_SCOPE,
  });
}
$('fspconnect').onclick = spConnect;
async function spToken(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: fset.spotifyId, ...params }) });
  if (!r.ok) { sp = {}; localStorage.removeItem('spotify'); throw new Error('Spotify-Anmeldung abgelaufen – im Fokus-Dialog neu verbinden.'); }
  const j = await r.json();
  sp = { access: j.access_token, refresh: j.refresh_token || sp.refresh, scope: j.scope || sp.scope, exp: Date.now() + (j.expires_in - 60) * 1000 };
  localStorage.spotify = JSON.stringify(sp);
}
async function spApi(method, path, body) {
  if (!sp.exp || sp.exp < Date.now()) await spToken({ grant_type: 'refresh_token', refresh_token: sp.refresh });
  return fetch('https://api.spotify.com/v1' + path, { method, headers: { Authorization: 'Bearer ' + sp.access, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
}
async function playSpotify() {
  const id = plId(fset.playlist);
  if (!id) return toast('Spotify-Link nicht erkannt. Erwartet: https://open.spotify.com/playlist/…');
  const uri = 'spotify:playlist:' + id;
  if (!sp.refresh) { location.href = uri; return; } // öffnet die Playlist in der Spotify-App
  try {
    let dev;
    for (let i = 0; i < 10 && !dev; i++) {
      const { devices = [] } = await (await spApi('GET', '/me/player/devices')).json();
      dev = devices.find(d => d.is_active) || devices.find(d => d.type === 'Computer') || devices[0];
      if (!dev && i === 0) location.href = uri; // Spotify-App starten
      if (!dev) await new Promise(r => setTimeout(r, 1500));
    }
    if (!dev) return toast('Spotify nicht gefunden – App öffnen und Fokus neu starten.');
    await spApi('PUT', `/me/player/shuffle?state=${!!fset.shuffle}&device_id=${dev.id}`).catch(() => {});
    const p = playlists?.find(x => x.id === id), total = p?.tracks?.total ?? p?.items?.total;
    const r = await spApi('PUT', '/me/player/play?device_id=' + dev.id, { context_uri: uri, ...(fset.shuffle && total && { offset: { position: Math.floor(Math.random() * total) } }) });
    toast(r.ok ? `♫ ${esc(p?.name || 'Work-Playlist')} läuft.` : r.status === 403 ? 'Spotify erlaubt das Starten nur mit Premium.' : 'Spotify-Fehler ' + r.status);
  } catch (e) { toast(esc(e.message)); }
}
// Mini-Player im laufenden Fokus
async function refreshPlayer() {
  lastPlayer = Date.now();
  const box = $('fplayer');
  if (!sp.refresh) return box.hidden = true;
  try {
    const r = await spApi('GET', '/me/player'), j = r.status === 200 ? await r.json() : null, it = j?.item;
    box.hidden = !it;
    if (!it) return;
    $('fpcover').src = (it.album || it.show)?.images?.at(-1)?.url || '';
    $('fptitle').textContent = it.name;
    $('fpartist').textContent = (it.artists || []).map(a => a.name).join(', ') || it.show?.name || '';
    $('fptoggle').textContent = j.is_playing ? '⏸' : '▶';
    $('fptoggle').dataset.playing = j.is_playing ? '1' : '';
    if (j.device?.volume_percent != null && document.activeElement !== $('fvol')) $('fvol').value = j.device.volume_percent;
  } catch { box.hidden = true; }
}
$('fplayer').onclick = async e => {
  const a = e.target.closest('[data-sp]')?.dataset.sp;
  if (!a) return;
  try {
    const r = a === 'toggle' ? await spApi('PUT', $('fptoggle').dataset.playing ? '/me/player/pause' : '/me/player/play') : await spApi('POST', '/me/player/' + a);
    if (r.status === 403) toast('Spotify erlaubt das Steuern nur mit Premium.');
  } catch (err) { toast(esc(err.message)); }
  setTimeout(refreshPlayer, 600);
};
$('fvol').onchange = () => spApi('PUT', '/me/player/volume?volume_percent=' + $('fvol').value).catch(() => {});

// Rückkehr von der Spotify-Anmeldung: Dialog gleich wieder öffnen, damit die Playlist gewählt werden kann
{
  const q = new URLSearchParams(location.search);
  if (q.get('state') && q.get('state') === sessionStorage.spState) {
    history.replaceState(null, '', SP_REDIRECT);
    if (q.get('code')) spToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: SP_REDIRECT, code_verifier: sessionStorage.spVerifier })
      .then(() => { toast('♫ Spotify verbunden – jetzt deine Work-Playlist antippen.'); openFocus(); }, e => toast(esc(e.message)));
    else toast('Spotify-Verbindung abgebrochen.');
  }
}
