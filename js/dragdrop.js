'use strict';
// Ziehen & Ablegen: Dateien aus der Liste in eine Spalte, Spalten umsortieren, Ordner aus dem Explorer auf die Seite

const DT = 'application/x-paper-path', DT_PANE = 'application/x-paper-pane';
const ZONES = { file: '.dropov, #newcol', pane: '.dropov', dir: '#open0, #open1, .dropzone' };
const dragKind = dt => dt.types.includes(DT) ? 'file' : dt.types.includes(DT_PANE) ? 'pane' : dt.types.includes('Files') ? 'dir' : null;
const zoneOf = (e, kind) => { const z = kind && e.target.closest?.(ZONES[kind]); return z && !z.closest('.dragsrc') ? z : null; };
const mark = zone => document.querySelectorAll('.over').forEach(x => x.classList.toggle('over', x === zone));

document.addEventListener('dragstart', e => {
  const it = e.target.closest?.('#list [data-path]'), head = e.target.closest?.('.pane .titles');
  if (it) {
    e.dataTransfer.setData(DT, it.dataset.path);
    e.dataTransfer.setData('text/plain', it.querySelector('.t')?.textContent || it.dataset.path);
    e.dataTransfer.effectAllowed = 'copy';
    document.body.classList.add('dragfile');
  } else if (head) {
    const pane = panes.find(p => p.el.contains(head));
    e.dataTransfer.setData(DT_PANE, String(panes.indexOf(pane)));
    e.dataTransfer.effectAllowed = 'move';
    pane.el.classList.add('dragsrc');
    document.body.classList.add('dragpane');
  }
});
const endDrag = () => {
  document.body.classList.remove('dragfile', 'dragpane', 'dragdir');
  document.querySelectorAll('.dragsrc').forEach(x => x.classList.remove('dragsrc'));
  mark(null);
};
document.addEventListener('dragend', endDrag);

let dirTimer;
document.addEventListener('dragover', e => {
  const kind = dragKind(e.dataTransfer);
  if (!kind) return;
  e.preventDefault(); // sonst öffnet der Browser eine Datei selbst
  const zone = zoneOf(e, kind);
  mark(zone); zone?.classList.add('over');
  e.dataTransfer.dropEffect = !zone && kind !== 'dir' ? 'none' : kind === 'pane' ? 'move' : 'copy';
  if (kind === 'dir') { document.body.classList.add('dragdir'); clearTimeout(dirTimer); dirTimer = setTimeout(() => document.body.classList.remove('dragdir'), 200); }
});

// Spalte `from` an die Stelle von `to` setzen; Scrollstände bleiben erhalten
function movePane(from, to) {
  const keep = [...from.el.querySelectorAll('.pb, .vc, .annp')].map(x => [x, x.scrollTop]);
  const i = panes.indexOf(from), j = panes.indexOf(to);
  if (i < j) to.el.after(from.el); else to.el.before(from.el);
  panes.splice(i, 1); panes.splice(j, 0, from);
  keep.forEach(([x, t]) => x.scrollTop = t);
  setActive(from);
}

document.addEventListener('drop', async e => {
  const kind = dragKind(e.dataTransfer), zone = zoneOf(e, kind);
  const path = e.dataTransfer.getData(DT), from = panes[e.dataTransfer.getData(DT_PANE)];
  endDrag();
  if (!kind) return;
  e.preventDefault();
  if (kind === 'file') {
    if (!zone) return;
    const pane = zone.id === 'newcol' ? addPane() : panes.find(p => p.el.contains(zone));
    setActive(pane);
    return openFile(pane, path);
  }
  if (kind === 'pane') {
    const to = zone && panes.find(p => p.el.contains(zone));
    if (from && to && from !== to) movePane(from, to);
    return;
  }
  const item = [...e.dataTransfer.items].find(i => i.kind === 'file');
  if (!item) return;
  if (!item.getAsFileSystemHandle) return toast('Ordner hierher ziehen geht nur in Chrome, Edge oder Opera.');
  const handleP = item.getAsFileSystemHandle(); // muss noch im Ereignis selbst aufgerufen werden
  const slot = zone?.id === 'open1' ? 1 : zone?.id === 'open0' ? 0
    : zone?.matches('.dropzone') ? +$('pickdlg').dataset.slot
    : !roots[0] ? 0 : !roots[1] ? 1 : -1;
  const h = await handleP;
  if (h?.kind !== 'directory') return toast('Bitte einen <b>Ordner</b> ziehen, keine einzelne Datei – Links zwischen Notizen und PDFs brauchen den ganzen Ordner.');
  if (slot < 0) return toast('Links und rechts ist schon ein Ordner offen: zum Ersetzen den Ordner oben auf „Links“ oder „Rechts“ ziehen.');
  useFolder(slot, h);
});
