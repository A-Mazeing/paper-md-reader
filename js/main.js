'use strict';
// Start: zwei Spalten anlegen, Liste zeichnen, laufenden Fokus fortsetzen

addPane(); addPane(); setActive(panes[0]);
renderList();

// nach dem Neuladen: laufenden Fokus fortsetzen oder sauber beenden
if (focusEnd > Date.now()) { tickFocus(); if (plan?.phase !== 'break') helperOn(); }
else if (focusEnd) plan ? nextPhase() : stopFocus(true);
