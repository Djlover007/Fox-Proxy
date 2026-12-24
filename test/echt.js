'use strict';
// Echte Gratis-Proxys: kommen Windows- und Android-Technik zum gleichen Ergebnis? Aufruf: ECHT=1 node test/echt.js [Anzahl]
const node = require('../windows/core.js'), java = require('./java.js');
const N = +process.argv[2] || 300, PAR = 30, get = async u => (await fetch(u)).text();
const cnt = (a, f) => { const m = {}; a.forEach(r => { const k = String(f(r)); m[k] = (m[k] || 0) + 1; }); return JSON.stringify(Object.fromEntries(Object.entries(m).sort((x, y) => y[1] - x[1]).slice(0, 10))); };
const mw = a => (a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1);
(async () => {
  const B = 'https://raw.githubusercontent.com/'; let l = [];
  for (const [t, u] of [['http', 'monosans/proxy-list/main/proxies/http.txt'], ['socks5', 'monosans/proxy-list/main/proxies/socks5.txt'], ['socks4', 'monosans/proxy-list/main/proxies/socks4.txt'], ['http', 'proxifly/free-proxy-list/main/proxies/protocols/http/data.txt'], ['socks5', 'proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt']])
    l.push(...(await get(B + u)).split(/\s+/).filter(Boolean).map(x => { const m = /^(?:\w+:\/\/)?([\d.]+):(\d+)$/.exec(x); return m && { type: t, host: m[1], port: +m[2] }; }).filter(Boolean).slice(0, 4000));
  const seen = new Set(); l = l.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]).filter(x => !seen.has(x.host + x.port) && seen.add(x.host + x.port)).slice(0, N);
  const en = await node.environment(new node.Ctx()), ej = await java.environment(new java.Ctx()); console.log('Node', en.ip, en.online, en.tls, en.html.length, '| Java', ej.ip, ej.online, ej.tls, ej.html.length);
  const A = [], C = []; let i = 0; const opt = { timeout: 8000, anon: true, https: true, tamper: true, rounds: 1 };
  const lauf = async (core, env, x) => { const t = Date.now(), r = await core.runTest(new core.Ctx(), { ...x, ...opt }, env); r.sek = (Date.now() - t) / 1000; return r; };
  await Promise.all(Array.from({ length: PAR }, async () => { while (i < l.length) { const k = i++, x = l[k]; if (k % 2) { A[k] = await lauf(node, en, x); C[k] = await lauf(java, ej, x); } else { C[k] = await lauf(java, ej, x); A[k] = await lauf(node, en, x); } } }));
  for (const [n, R] of [['Windows (Node)', A], ['Android (Java)', C]]) { const ok = R.filter(r => r.ok), no = R.filter(r => !r.ok); console.log(`\n=== ${n}: ${R.length} getestet, ${ok.length} gehen, wackelig ${ok.filter(r => r.weak).length} | s tot ${mw(no.map(r => r.sek))} (max ${Math.max(...no.map(r => r.sek)).toFixed(0)}) | s gut ${mw(ok.map(r => r.sek))} (max ${Math.max(...ok.map(r => r.sek)).toFixed(0)}) | beantwortet ${mw(ok.map(r => (r.got || 0) / (r.asked || 1) * 100))} %`); console.log('Seite', cnt(ok, r => r.html), '| Zert', cnt(ok, r => r.cert), '| HTTPS', cnt(ok, r => r.https), '| Anon', cnt(ok, r => r.anon), '| Art', cnt(ok, r => r.kind), '\nFehler', cnt(no, r => r.error)); }
  const both = l.map((x, k) => k).filter(k => A[k].ok && C[k].ok); console.log('\nbeide:', both.length, '| nur Node:', A.filter((r, k) => r.ok && !C[k].ok).length, '| nur Java:', C.filter((r, k) => r.ok && !A[k].ok).length, '| wackelig', cnt(both, k => !!A[k].weak + '>' + !!C[k].weak), '| anon', cnt(both, k => A[k].anon + '>' + C[k].anon), '| https', cnt(both, k => A[k].https + '>' + C[k].https), '| zert', cnt(both, k => A[k].cert + '>' + C[k].cert), '| art', cnt(both, k => A[k].kind + '>' + C[k].kind));
  process.exit(0);
})().catch(e => { console.log('FEHLER', e); process.exit(1); });
