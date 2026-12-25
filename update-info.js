'use strict';
// Schreibt die kleine Datei ans Release, aus der die App von einer neuen Version erfaehrt (index.html, newest).
// Aufruf: node update-info.js <Version> <APK oder Installer> <Ziel.json> <Neuigkeiten: notes.md oder eine fertige .json>
const fs = require('fs'), path = require('path');
const [ver, file, out, src] = process.argv.slice(2), text = fs.readFileSync(src, 'utf8');
const info = {
  version: Number(ver),
  file: path.basename(file),
  size: fs.statSync(file).size,
  notes: src.endsWith('.json') ? JSON.parse(text).notes : text.split(/\r?\n/).map(l => l.replace(/^[\s*•-]+/, '').trim()).filter(Boolean)
};
if (!(info.version > 0) || info.size < 100000 || !info.notes.length) { console.error('Unvollstaendig: ' + JSON.stringify(info)); process.exit(1); }
fs.writeFileSync(out, JSON.stringify(info, null, 1) + '\n');
console.log(JSON.stringify(info));
