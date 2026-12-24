'use strict';
// Welche Reihenfolge der weiteren Pruefungen bringt bei echten Proxys die meisten Antworten? Zufaellig verteilt, damit es fair ist.
const core = require('../windows/core.js'), alt = require('./core7.js'), get = async u => (await fetch(u)).text(), C = core.C;
const all = async (n, a, f) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < a.length) await f(a[i++]); })); };
const mw = a => (a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1);
(async () => {
  const B = 'https://raw.githubusercontent.com/'; let l = [];
  for (const [t, u] of [['http', 'monosans/proxy-list/main/proxies/http.txt'], ['socks5', 'monosans/proxy-list/main/proxies/socks5.txt'], ['socks4', 'monosans/proxy-list/main/proxies/socks4.txt'], ['http', 'proxifly/free-proxy-list/main/proxies/protocols/http/data.txt'], ['http', 'vakhov/fresh-proxy-list/master/http.txt']])
    l.push(...(await get(B + u)).split(/\s+/).filter(Boolean).map(x => { const m = /^(?:\w+:\/\/)?([\d.]+):(\d+)$/.exec(x); return m && { type: t, host: m[1], port: +m[2] }; }).filter(Boolean).slice(0, 5000));
  const seen = new Set(); l = l.filter(x => !seen.has(x.host + x.port) && seen.add(x.host + x.port)); l = l.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, 4200);
  const ctx = new core.Ctx(), env = await core.environment(ctx), V = [['3 gleichzeitig', 3, false], ['3 + nochmal', 3, true], ['2 gleichzeitig', 2, false], ['2 + nochmal', 2, true], ['nacheinander', 1, false], ['nacheinander + nochmal', 1, true], ['Version 7']], res = V.map(() => []);
  // C.PAR und C.RETRY gelten fuer alle: deshalb eigene Kopien des Kerns laden
  const kopie = V.map(v => { if (v.length < 2) return null; delete require.cache[require.resolve('../windows/core.js')]; const c = require('../windows/core.js'); c.C.PAR = v[1]; c.C.RETRY = v[2]; return c; });
  let n = 0; const t0 = Date.now();
  await all(60, l, async x => { const k = n++ % V.length, t = Date.now(); let r; if (!kopie[k]) r = await alt.runTest({ ...x, timeout: 8000, realIp: env.ip, anon: true, https: true, tamper: true, rounds: 1 }, alt.C.gen).catch(() => ({ ok: false })); else r = await kopie[k].runTest(new kopie[k].Ctx(), { ...x, timeout: 8000, anon: true, https: true, tamper: true }, env); r.sek = (Date.now() - t) / 1000; r.h = x.type === 'http'; res[k].push(r); });
  console.log('Dauer', ((Date.now() - t0) / 1000).toFixed(0), 's fuer', l.length);
  V.forEach((v, k) => { const a = res[k], ok = a.filter(r => r.ok), h = ok.filter(r => r.h), s = ok.filter(r => !r.h), pc = (a, f) => (a.length ? Math.round(a.filter(f).length / a.length * 100) : 0) + ' %';
    console.log(`${v[0].padEnd(24)} gehen ${String(ok.length).padStart(3)}/${a.length} | s gut ${mw(ok.map(r => r.sek))} tot ${mw(a.filter(r => !r.ok).map(r => r.sek))} | HTTP-Proxys (${h.length}): HTTPS ${pc(h, r => r.https)}, anonym geklaert ${pc(h, r => r.anon)}, Seite geklaert ${pc(h, r => r.html)}, Zert bad ${pc(h, r => r.cert === 'bad')} | SOCKS (${s.length}): HTTPS ${pc(s, r => r.https)}, Seite ${pc(s, r => r.html)}, Zert bad ${pc(s, r => r.cert === 'bad')}`); });
  process.exit(0);
})().catch(e => { console.log('FEHLER', e); process.exit(1); });
