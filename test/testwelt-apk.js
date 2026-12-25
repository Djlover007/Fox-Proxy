'use strict';
// Stellt das fertige Android-Projekt fuer den Emulator auf die Testwelt um (nur Test-APK): eigene Pruefdienste und deren Zertifikat.
const fs = require('fs'), path = require('path'), W = require('./welt.js'), app = 'android/app/src/main/', core = app + 'java/de/foxproxy/app/ProxyCore.java';
let s = fs.readFileSync(core, 'utf8'); const d = W.dienste('10.0.2.2'), lit = v => (Array.isArray(v) ? '{' + v.map(lit).join(', ') + '}' : JSON.stringify(v));
for (const k of Object.keys(d)) { const r = new RegExp('(static String(?:\\[\\])* ' + k + ' = )[^;]*;'); if (!r.test(s)) throw new Error('nicht gefunden: ' + k); s = s.replace(r, (m, a) => a + lit(d[k]) + ';'); }
fs.writeFileSync(core, s);
{ const f = app + 'res/raw/anbieter.js', a = fs.readFileSync(f, 'utf8'); if (!a.includes('local:false')) throw new Error('finder.js: local nicht gefunden'); fs.writeFileSync(f, a.replace('local:false', 'local:true')); } // Adressen der Testwelt sind lokal
fs.mkdirSync(app + 'res/raw', { recursive: true }); fs.copyFileSync(W.ca(), app + 'res/raw/test_ca.pem');
fs.writeFileSync(app + 'res/xml/test_net.xml', '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config><base-config cleartextTrafficPermitted="true"><trust-anchors><certificates src="system" /><certificates src="@raw/test_ca" /></trust-anchors></base-config></network-security-config>\n');
const m = app + 'AndroidManifest.xml'; fs.writeFileSync(m, fs.readFileSync(m, 'utf8').replace('<application', '<application android:networkSecurityConfig="@xml/test_net"'));
console.log('Testwelt eingebaut');
