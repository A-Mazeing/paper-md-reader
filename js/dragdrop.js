'use strict';
// Ziehen & Ablegen: Dateien aus der Liste in eine Spalte, Ordner aus dem Explorer auf die Seite

const DT = 'application/x-paper-path';
const ZONES = '.dropov, #newcol, #open0, #open1, .dropzone';
$('list').addEventListener('dragstart', e => {
  const it = e.target.closest('[data-path]');
  if (!it) return;
  e.dataTransfer.setData(DT, it.dataset.path);
  e.dataTransfer.setData('text/plain', it.querySelector('.t')?.textContent || it.dataset.path);
  e.dataTransfer.effectAllowed = 'copy';
  document.body.classList.add('dragfile');
});
document.addEventListener('dragend', () => document.body.classList.remove('dragfile'));

let dirTimer;
const mark = zone => document.querySelectorAll('.over').forEach(x => x.classList.toggle('over', x === zone));
document.addEventListener('dragover', e => {
  const ours = e.dataTransfer.types.includes(DT), ext = !ours && e.dataTransfer.types.includes('Files');
  if (!ours && !ext) return;
  e.preventDefault(); // sonst öffnet der Browser die Datei selbst
  let zone = e.target.closest?.(ZONES);
  if (zone && ours !== zone.matches('.dropov, #newcol')) zone = null; // Dateien nur in Spalten, Ordner nur auf Ordner-Ziele
  mark(zone); zone?.classList.add('over');
  e.dataTransfer.dropEffect = ours && !zone ? 'none' : 'copy';
  if (ext) { document.body.classList.add('dragdir'); clearTimeout(dirTimer); dirTimer = setTimeout(() => document.body.classList.remove('dragdir'), 200); }
});

document.addEventListener('drop', async e => {
  const path = e.dataTransfer.getData(DT), zone = e.target.closest?.(ZONES);
  mark(null);
  document.body.classList.remove('dragfile', 'dragdir');
  if (path) {
    e.preventDefault();
    if (!zone?.matches('.dropov, #newcol')) return;
    const pane = zone.id === 'newcol' ? addPane() : panes.find(p => p.el.contains(zone));
    setActive(pane);
    return openFile(pane, path);
  }
  const item = [...e.dataTransfer.items].find(i => i.kind === 'file');
  if (!item) return;
  e.preventDefault();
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
