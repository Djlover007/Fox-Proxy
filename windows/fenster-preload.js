'use strict';
// Leiste im Anmelde-Fenster (browser.html): zeigt, was gefunden wurde, und meldet den Tipp auf „übernehmen“
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('foxLeiste', { take: () => ipcRenderer.send('anb:take'), on: f => ipcRenderer.on('anb:stand', (e, d) => f(d)) });
