'use strict';
// Prueft finder.js + anbieter.js auf nachgebauten Anbieter-Seiten in einem echten Browser (Chrome).
// Aufruf: NODE_PATH=<Ordner mit playwright-core> node test/seiten.js
const { chromium } = require('playwright-core'), fs = require('fs'), path = require('path');
const lies = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), INJ = '(function(){' + lies('finder.js') + '\n' + lies('anbieter.js') + '})();';
let bad = 0; const show = l => l.map(x => (x.type || '?') + ' ' + x.host + ':' + x.port + (x.user ? ' ' + x.user + '/' + x.pass : '') + (x.mask ? ' verdeckt' : '') + (x.exp ? ' bis ' + x.exp : '')).join(' | ');
const A = n => '45.67.89.' + n, css = '<style>.r{display:flex;gap:10px}.r>div{width:120px}.weg{display:none}</style>';
const zwei = 'auto 45.67.89.10:8080 fuchs/geh31m | auto 45.67.89.11:8081 fuchs/geh31m';
const S = {
  'Tabelle': [`<table><thead><tr><th>IP Address</th><th>Port</th><th>Username</th><th>Password</th><th>Country</th><th>Expires</th></tr></thead><tbody><tr><td>${A(10)}</td><td>8080</td><td>fuchs</td><td>geh31m</td><td>US</td><td>2027-03-01</td></tr><tr><td>${A(11)}</td><td>8081</td><td>fuchs</td><td>geh31m</td><td>DE</td><td>2027-03-02</td></tr></table>`, 'auto 45.67.89.10:8080 fuchs/geh31m bis 2027-03-01 | auto 45.67.89.11:8081 fuchs/geh31m bis 2027-03-02'],
  'Tabelle mit verdecktem Passwort und Kopieren-Knopf': [`<table><tr><th></th><th>Proxy</th><th>Login</th><th>Passwort</th></tr><tr><td><input type=checkbox></td><td>${A(10)}:8080</td><td>fuchs</td><td><span>••••••••</span><button data-clipboard-text="geh31m">⧉</button></td></tr><tr><td><input type=checkbox></td><td>${A(11)}:8081</td><td>fuchs</td><td><span>••••••••</span><button data-clipboard-text="geh31m">⧉</button></td></tr></table>`, zwei],
  'Spalten aus div': [css + `<div class=k><div class="r h"><div>Proxy Address</div><div>Port</div><div>Username</div><div>Password</div><div>Country</div></div><div class=body><div class=r><div><span>${A(10)}</span></div><div>8080</div><div>fuchs</div><div>geh31m</div><div><img alt=x> United States<br><small>New York</small></div></div><div class=r><div><span>${A(11)}</span></div><div>8081</div><div>fuchs</div><div>geh31m</div><div>Germany<br><small>Berlin</small></div></div></div></div>`, zwei],
  'Spalten aus div, nur einer': [css + `<div class="r h"><div>IP</div><div>Port</div><div>User</div><div>Pass</div></div><div class=r><div>${A(10)}</div><div>8080</div><div>fuchs</div><div>geh31m</div></div>`, 'auto 45.67.89.10:8080 fuchs/geh31m'],
  'role=row': [`<div role=table><div role=row><div role=columnheader>Host</div><div role=columnheader>HTTP Port</div><div role=columnheader>SOCKS5 Port</div><div role=columnheader>Username</div><div role=columnheader>Password</div></div><div role=row><div role=cell>${A(10)}</div><div role=cell>8080</div><div role=cell>1080</div><div role=cell>fuchs</div><div role=cell>geh31m</div></div></div>`, 'http 45.67.89.10:8080 fuchs/geh31m'],
  'Karte mit Beschriftung': [css + `<div class=card><h3>Residential</h3><div class=r><div>Host</div><div>gate.fuchsproxy.com</div></div><div class=r><div>Port</div><div>7000</div></div><div class=r><div>Username</div><div>kunde1</div></div><div class=r><div>Password</div><div>geh31m</div></div></div>`, 'auto gate.fuchsproxy.com:7000 kunde1/geh31m'],
  'Felder nur zum Lesen': [`<label>Hostname <input readonly value="gate.fuchsproxy.com"></label><label>Port <input readonly value="7000"></label><label>Username <input readonly value="kunde1"></label><label>Password <input type=password readonly value="geh31m"></label>`, 'auto gate.fuchsproxy.com:7000 kunde1/geh31m'],
  'Textfeld mit fertiger Liste': [`<h1>Proxy generator</h1><select><option>US</option></select><textarea readonly>res-v2.pr.fuchsproxy.com:8080:fuchs-session-111111-ttl-600:geh31m\nres-v2.pr.fuchsproxy.com:8080:fuchs-session-222222-ttl-600:geh31m</textarea>`, 'auto res-v2.pr.fuchsproxy.com:8080 fuchs-session-111111-ttl-600/geh31m | auto res-v2.pr.fuchsproxy.com:8080 fuchs-session-222222-ttl-600/geh31m'],
  'Liste in pre': [`<pre><code>http://fuchs:geh31m@${A(10)}:8080\nhttp://fuchs:geh31m@${A(11)}:8081</code></pre>`, zwei.replace(/auto/g, 'http')],
  'Adresse in Stuecken': [`<p><span>${A(10)}</span>:<span>8080</span></p><p><b>${A(11)}</b><i>:</i><u>8081</u></p><p>Username: <b>fuchs</b></p><p>Password: <b>geh31m</b></p>`, zwei],
  'Zugang einmal oben': [`<div>Login: fuchs</div><div>Password: geh31m</div><ul><li>${A(10)}:8080</li><li>${A(11)}:8081</li></ul>`, zwei],
  'Kopieren-Knopf mit ganzem Proxy': [`<ul><li>US 1 <button data-clipboard-text="${A(10)}:8080:fuchs:geh31m">Copy</button></li><li>US 2 <button data-clipboard-text="${A(11)}:8081:fuchs:geh31m">Copy</button></li></ul>`, zwei],
  'Anmeldeseite': [`<form><input name=email value="mrfox@example.de"><input type=password value="meinpasswort1"><button>Login</button></form><footer>Version 1.2.3.4 · Your IP: 84.133.12.5</footer>`, ''],
  'Anmelde-Protokoll': [`<table><tr><th>Date</th><th>IP</th><th>Browser</th></tr><tr><td>2026-12-25 04:10</td><td>84.133.12.5</td><td>Chrome 120.0.0.0</td></tr><tr><td>2026-12-24 04:10</td><td>84.133.12.6</td><td>Chrome 120.0.0.0</td></tr></table>`, ''],
  'Freigegebene IPs': [`<h2>IP Whitelist</h2><ul><li>84.133.12.5 <button>x</button></li><li>84.133.12.6 <button>x</button></li></ul><p>Port range 10000-20000</p>`, ''],
  'Beispiel in der Anleitung': [`<pre>curl -x http://USERNAME:PASSWORD@proxy.example.com:8080 https://ipinfo.io\ncurl -x 1.2.3.4:8080</pre>`, ''],
  'Verstecktes zaehlt nicht': [css + `<div class=weg>${A(10)}:8080:a:b1234</div><template>${A(11)}:8080</template><script type="text/plain">${A(12)}:8080</script>`, ''],
  'Daten im Seitenkopf': [`<div id=app data-page='{"props":{"proxies":[{"ip":"${A(10)}","port":8080,"username":"fuchs","password":"geh31m"},{"ip":"${A(11)}","port":8081,"username":"fuchs","password":"geh31m"}]}}'></div>`, zwei],
  'Shadow DOM': [`<x-liste></x-liste><script>customElements.define('x-liste',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<p>${A(10)}:8080:fuchs:geh31m</p><p>${A(11)}:8081:fuchs:geh31m</p>'}})</script>`, zwei],
  'Symbol-Schrift neben dem Wert': [css + `<div class="r h"><div>IP</div><div>Port</div><div>Username</div><div>Password</div></div>` + [10, 11].map((n, i) => `<div class=r><div>${A(n)}<span class="material-icons">content_copy</span></div><div>808${i}</div><div>fuchs <i class="mdi icon-copy">copy</i></div><div>geh31m <button>Copy</button></div></div>`).join(''), zwei],
  'Knopf, der selbst der Proxy ist': [`<button>${A(10)}:8080:fuchs:geh31m</button> <button>${A(11)}:8081:fuchs:geh31m</button>`, zwei],
  'Karte mit Kopieren-Knöpfen dazwischen': [`<div>Host</div><div>gate.fuchsproxy.com <button>Copy</button></div><div>Port</div><div>7000 <button>Copy</button></div><div>Username</div><div>kunde1 <button>Copy</button></div><div>Password</div><div>••••• <button data-clipboard-text="geh31m">Copy</button></div>`, 'auto gate.fuchsproxy.com:7000 kunde1/geh31m'],
  'Klassen-Karten mit Titelzeile': [css + [10, 11].map((n, i) => `<div class=card><div><span>IP:</span> <b>${A(n)}</b></div><div><span>Port:</span> <b>808${i}</b></div><div><span>Login:</span> <b>fuchs</b></div><div><span>Password:</span> <b>geh31m</b></div><div><span>Expires:</span> <b>01.03.2027</b></div></div>`).join(''), 'auto 45.67.89.10:8080 fuchs/geh31m bis 2027-03-01 | auto 45.67.89.11:8081 fuchs/geh31m bis 2027-03-01']
};
const JS = JSON.stringify({ data: { sub_users: [{ uuid: 'x', name: 'fuchs', status: 'active', ip_list: [{ ip: A(10), http_port: 8080, socks5_port: 1080, username: 'fuchs', password: 'geh31m' }] }] } });
// Seiten, bei denen etwas passieren muss: [html, was getan wird, Ergebnis]
const D = {
  'fetch': [`<p id=o>…</p><script>fetch('/api/json').then(r=>r.json()).then(j=>o.textContent='geladen')</script>`, null, 'http 45.67.89.10:8080 fuchs/geh31m'],
  'XHR': [`<script>var x=new XMLHttpRequest();x.open('GET','/api/json');x.send()</script>`, null, 'http 45.67.89.10:8080 fuchs/geh31m'],
  'XHR als JSON': [`<script>var x=new XMLHttpRequest();x.open('GET','/api/json');x.responseType='json';x.send()</script>`, null, 'http 45.67.89.10:8080 fuchs/geh31m'],
  'fetch, Text zum Herunterladen': [`<script>fetch('/api/text').then(r=>r.blob()).then(b=>URL.createObjectURL(b))</script>`, null, zwei],
  'im Browser erzeugte Datei': [`<button onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['ip,port,user,pass\\n${A(10)},8080,fuchs,geh31m\\n${A(11)},8081,fuchs,geh31m'],{type:'text/csv'}));a.download='p.csv'">Export</button>`, p => p.click('button'), zwei],
  'data-Link': [`<a download=p.txt href="data:text/plain,${encodeURIComponent(A(10) + ':8080:fuchs:geh31m\n' + A(11) + ':8081:fuchs:geh31m')}">Download</a>`, p => p.click('a'), zwei],
  'Kopieren (Zwischenablage)': [`<button onclick="navigator.clipboard.writeText('${A(10)}:8080:fuchs:geh31m\\n${A(11)}:8081:fuchs:geh31m').catch(()=>0)">Copy all</button>`, p => p.click('button'), zwei],
  'Kopieren (altes execCommand)': [`<button onclick="const t=document.createElement('textarea');t.value='${A(10)}:8080:fuchs:geh31m\\n${A(11)}:8081:fuchs:geh31m';document.body.append(t);t.select();document.execCommand('copy');t.remove()">Copy all</button>`, p => p.click('button'), zwei],
  'nur das Passwort kopiert': [`<table><tr><th>IP</th><th>Port</th><th>Login</th><th>Password</th></tr><tr><td>${A(10)}</td><td>8080</td><td>fuchs</td><td>•••••• <button onclick="navigator.clipboard.writeText('geh31m').catch(()=>0)">⧉</button></td></tr><tr><td>${A(11)}</td><td>8081</td><td>fuchs</td><td>•••••• <button>⧉</button></td></tr></table>`, p => p.click('button'), 'auto 45.67.89.10:8080 fuchs/geh31m | auto 45.67.89.11:8081 fuchs/ verdeckt'],
  'Passwort aufdecken': [`<table><tr><th>IP</th><th>Port</th><th>Login</th><th>Password</th></tr><tr><td>${A(10)}</td><td>8080</td><td>fuchs</td><td id=p>••••••</td></tr></table><button onclick="p.textContent='geh31m'">Show</button>`, async p => { await p.waitForTimeout(900); await p.evaluate(() => __foxAnb()); await p.click('button'); }, 'auto 45.67.89.10:8080 fuchs/geh31m'],
  'blaettern': [`<div id=l>${A(10)}:8080:fuchs:geh31m</div><button onclick="l.textContent='${A(11)}:8081:fuchs:geh31m'">2</button>`, async p => { await p.waitForTimeout(900); await p.evaluate(() => __foxAnb()); await p.click('button'); }, zwei],
  'Ereignis-Strom haelt nichts auf': [`<p>${A(10)}:8080:fuchs:geh31m</p><p>${A(11)}:8081:fuchs:geh31m</p><script>window.OK=0;new EventSource('/api/strom').onmessage=e=>{OK++};fetch('/api/strom').then(async r=>{const s=r.body.getReader();await s.read();OK+=10})</script>`, null, zwei]
};
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] }), c = await b.newContext({ viewport: { width: 412, height: 860 } });
  await c.addInitScript({ content: INJ });
  const http = require('http'), srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/api/json') { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JS); } if (u === '/api/text') { r.writeHead(200, { 'Content-Type': 'text/plain' }); return r.end(`${A(10)}:8080:fuchs:geh31m\n${A(11)}:8081:fuchs:geh31m`); }
    if (u === '/api/strom') { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.write('data: 1\n\n'); return setTimeout(() => r.end(), 3000); }
    const s = S[u.slice(1)] || D[u.slice(1)]; r.writeHead(s ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' }); r.end('<!doctype html><title>Anbieter</title><body>' + (s ? s[0] : '')); }); await new Promise(k => srv.listen(8501, k));
  const errs = [];
  for (const [n, s] of Object.entries(S).map(([n, s]) => [n, [s[0], null, s[1]]]).concat(Object.entries(D))) {
    if (process.env.NUR && !n.includes(process.env.NUR)) continue;
    const p = await c.newPage(); p.on('pageerror', e => errs.push(n + ': ' + e)); await p.goto('http://localhost:8501/' + encodeURIComponent(n)); if (s[1]) await s[1](p);
    let g = '', o = {}; for (let i = 0; i < 6; i++) { await p.waitForTimeout(i ? 550 : 250); o = JSON.parse(await p.evaluate(() => __foxAnb())); g = show(o.items || []); if (g === s[2] && (g || i > 1)) break; }
    const ok = g === s[2]; if (!ok) bad++; console.log((ok ? 'ok    ' : 'FEHLT ') + n + (ok ? '' : '\n   ist:  ' + g + '\n   soll: ' + s[2] + '\n   ' + JSON.stringify(await p.evaluate(() => 0))));
    if (n === 'Anmeldeseite') { const l = o.login === true && !JSON.stringify(o).includes('meinpasswort'); if (!l) bad++; console.log((l ? 'ok    ' : 'FEHLT ') + 'Anmeldung erkannt, eingetipptes Passwort nicht gelesen'); }
    if (n.startsWith('Ereignis')) { const l = await p.evaluate(() => OK) > 9; if (!l) bad++; console.log((l ? 'ok    ' : 'FEHLT ') + 'Seite bekommt ihren Strom weiter'); }
    await p.close();
  }
  if (errs.length) { bad++; console.log('FEHLT Fehler in den Seiten: ' + errs.join(' | ')); }
  await b.close(); srv.close(); console.log(bad ? bad + ' FEHLER' : 'alles ok'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('ABBRUCH', e); process.exit(1); });
