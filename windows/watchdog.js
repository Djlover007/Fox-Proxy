'use strict';
// Aufpasser fuer "Fuer den ganzen PC": stuerzt Fox Proxy ab oder wird es hart beendet, setzt dieser kleine
// Prozess den Windows-Proxy zurueck. Sonst haette der PC kein Internet mehr.
const fs = require('fs'), { spawn } = require('child_process');
const [, , mode, pid, file] = process.argv;
if (mode === 'start') { // Ueber einen Zwischenschritt starten: so beendet der Task-Manager ihn nicht mit
  spawn(process.execPath, [__filename, 'watch', pid, file], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
  setTimeout(() => process.exit(0), 50);
} else {
  const sysproxy = require('./sysproxy');
  setInterval(() => {
    if (!sysproxy.mine(file, pid)) process.exit(0); // ordentlich ausgeschaltet
    if (sysproxy.alive(pid)) return;
    try { sysproxy.restore(file); } catch (e) { return; }
    setTimeout(() => process.exit(0), 5000); // refresh() laeuft noch
  }, 1000);
}
