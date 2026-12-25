'use strict';
// Läuft in den Seiten der Anbieter vor deren eigenen Skripten: bringt finder.js + anbieter.js hinein. Kein Zugriff auf Fox Proxy.
const { ipcRenderer, webFrame } = require('electron');
if (process.isMainFrame) { const c = ipcRenderer.sendSync('anb:code'); if (c) webFrame.executeJavaScript(c).catch(() => {}); }
