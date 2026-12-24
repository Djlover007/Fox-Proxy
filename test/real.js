'use strict';
// Version 7 gegen echte Gratis-Proxys: wie viele gehen, wie viele gelten faelschlich als verdaechtig, wie lange dauert es?
const core = require(process.argv[2] || '../windows/core.js');
const N = +process.argv[3] || 300, PAR = 30;
const get = async u => (await fetch(u)).text();
(async () => {
  const ex = await get('http://example.com/');
  console.log('example.com vollstaendig:\n' + ex + '\n-> Pruefung in Version 7:', core.htmlState ? core.htmlState(ex) : '?');
  console.log('captive.apple.com:', JSON.stringify(await get('http://captive.apple.com/hotspot-detect.html')));
  console.log('httpbin show_env:', (await get('http://httpbin.org/get?show_env=1')).replace(/\s+/g, ' '));
  const B = 'https://raw.githubusercontent.com/';
  let l = [];
  for (const [t, u] of [['http', 'monosans/proxy-list/main/proxies/http.txt'], ['socks5', 'monosans/proxy-list/main/proxies/socks5.txt'], ['socks4', 'monosans/proxy-list/main/proxies/socks4.txt'], ['http', 'proxifly/free-proxy-list/main/proxies/protocols/http/data.txt'], ['socks5', 'proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt']])
    l.push(...(await get(B + u)).split(/\s+/).filter(Boolean).map(x => { const m = /^(?:\w+:\/\/)?([\d.]+):(\d+)$/.exec(x); return m && { type: t, host: m[1], port: +m[2] }; }).filter(Boolean).slice(0, 4000));
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  l = l.map(x => [rnd(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, N);
  const me = JSON.parse(await get('https://api.ipify.org/?format=json')).ip;
  for (const [name, auto] of [['Typ aus der Liste', 0], ['Typ Auto (halb so viele)', 1]]) {
    const items = auto ? l.slice(0, N / 2) : l, out = new Array(items.length), t0 = Date.now(); let i = 0;
    await Promise.all(Array.from({ length: PAR }, async () => { while (i < items.length) { const k = i++, t = Date.now(); out[k] = await core.runTest({ ...items[k], type: auto ? 'auto' : items[k].type, timeout: 8000, realIp: me, anon: true, https: true, tamper: true, rounds: 1 }, core.C.gen).catch(e => ({ ok: false, error: e.message })); out[k].sek = (Date.now() - t) / 1000; } }));
    const ok = out.filter(r => r.ok), cnt = (a, f) => { const m = {}; a.forEach(r => { const k = f(r); m[k] = (m[k] || 0) + 1; }); return JSON.stringify(Object.fromEntries(Object.entries(m).sort((x, y) => y[1] - x[1]).slice(0, 9))); };
    console.log(`\n=== ${name}: ${items.length} getestet, ${ok.length} gehen, ${((Date.now() - t0) / 1000).toFixed(0)} s, laengster ${Math.max(...out.map(r => r.sek)).toFixed(0)} s`);
    console.log('Manipulation:', cnt(ok, r => r.html), '| Zertifikat:', cnt(ok, r => r.cert), '| HTTPS:', cnt(ok, r => r.https), '| Anonymitaet:', cnt(ok, r => r.anon), '| Land leer:', ok.filter(r => !r.cc).length, '| Typ:', cnt(ok, r => r.type));
    console.log('Fehler:', cnt(out.filter(r => !r.ok), r => r.error), '| Sekunden pro totem:', (out.filter(r => !r.ok).reduce((a, r) => a + r.sek, 0) / Math.max(1, out.length - ok.length)).toFixed(1), '| pro gutem:', (ok.reduce((a, r) => a + r.sek, 0) / Math.max(1, ok.length)).toFixed(1));
  }
  process.exit(0);
})().catch(e => { console.log('FEHLER', e); process.exit(1); });
