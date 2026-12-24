'use strict';
// Version 7 und Version 8 an denselben echten Gratis-Proxys, direkt nacheinander (Reihenfolge wechselt).
const alt = require('./core7.js'), neu = require('../windows/core.js'), Runner = require('../windows/runner.js');
const N = +process.argv[2] || 400, PAR = 30, get = async u => (await fetch(u)).text();
const cnt = (a, f) => { const m = {}; a.forEach(r => { const k = String(f(r)); m[k] = (m[k] || 0) + 1; }); return JSON.stringify(Object.fromEntries(Object.entries(m).sort((x, y) => y[1] - x[1]).slice(0, 10))); };
const mw = a => (a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1);
(async () => {
  const B = 'https://raw.githubusercontent.com/'; let l = [];
  for (const [t, u] of [['http', 'monosans/proxy-list/main/proxies/http.txt'], ['socks5', 'monosans/proxy-list/main/proxies/socks5.txt'], ['socks4', 'monosans/proxy-list/main/proxies/socks4.txt'], ['http', 'proxifly/free-proxy-list/main/proxies/protocols/http/data.txt'], ['socks5', 'proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt']])
    l.push(...(await get(B + u)).split(/\s+/).filter(Boolean).map(x => { const m = /^(?:\w+:\/\/)?([\d.]+):(\d+)$/.exec(x); return m && { type: t, host: m[1], port: +m[2] }; }).filter(Boolean).slice(0, 4000));
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  l = l.map(x => [rnd(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const seen = new Set(); l = l.filter(x => !seen.has(x.host + x.port) && seen.add(x.host + x.port)).slice(0, N);
  const ctx = new neu.Ctx(), env = await neu.environment(ctx); console.log('Umgebung', { ip: env.ip, ips: env.ips, online: env.online, tls: env.tls, html: env.html.length });
  const v7 = async (x, ty) => { const t = Date.now(); let r; try { r = await alt.runTest({ ...x, type: ty, timeout: 8000, realIp: env.ip, anon: true, https: true, tamper: true, rounds: 1 }, alt.C.gen); } catch (e) { r = { ok: false, error: e.message }; } r.sek = (Date.now() - t) / 1000; return r; };
  const v8 = async (x, ty) => { const t = Date.now(); const r = await neu.runTest(ctx, { ...x, type: ty, timeout: 8000, anon: true, https: true, tamper: true, rounds: 1 }, env); r.sek = (Date.now() - t) / 1000; return r; };
  for (const auto of [0, 1]) {
    const items = auto ? l.slice(0, N / 2) : l, A = [], C = []; let i = 0;
    await Promise.all(Array.from({ length: PAR }, async () => { while (i < items.length) { const k = i++, x = items[k], ty = auto ? 'auto' : x.type; if (k % 2) { A[k] = await v7(x, ty); C[k] = await v8(x, ty); } else { C[k] = await v8(x, ty); A[k] = await v7(x, ty); } } }));
    // Bei Unterschieden beide noch zweimal: Gratis-Proxys sind wackelig
    let nur7 = [], nur8 = []; i = 0; const diff = items.map((x, k) => k).filter(k => A[k].ok !== C[k].ok);
    await Promise.all(Array.from({ length: PAR }, async () => { while (i < diff.length) { const k = diff[i++], x = items[k], ty = auto ? 'auto' : x.type; let a = A[k].ok ? 1 : 0, c = C[k].ok ? 1 : 0; for (let n = 0; n < 2; n++) { if ((await v7(x, ty)).ok) a++; if ((await v8(x, ty)).ok) c++; } if (a > c) nur7.push([x.type, x.host + ':' + x.port, a, c, C[k].error || '', A[k].connectMs, A[k].ms]); if (c > a) nur8.push([x.type, x.host + ':' + x.port, a, c, A[k].error || '', C[k].connectMs, C[k].ms]); } }));
    for (const [n, R] of [['Version 7', A], ['Version 8', C]]) {
      const ok = R.filter(r => r.ok), no = R.filter(r => !r.ok);
      console.log(`\n=== ${auto ? 'Auto' : 'Typ aus Liste'} · ${n}: ${R.length} getestet, ${ok.length} gehen | s pro totem ${mw(no.map(r => r.sek))} (max ${Math.max(...no.map(r => r.sek)).toFixed(0)}) | s pro gutem ${mw(ok.map(r => r.sek))} (max ${Math.max(...ok.map(r => r.sek)).toFixed(0)})`);
      console.log('Seite:', cnt(ok, r => r.html), '| Zert:', cnt(ok, r => r.cert), '| HTTPS:', cnt(ok, r => r.https), '| Anon:', cnt(ok, r => r.anon || (r.anonWhy ? 'ip fehlt' : '-')), '| Land leer:', ok.filter(r => !r.cc).length, '| Art:', cnt(ok, r => r.kind), '| Typ:', cnt(ok, r => r.type), '| wackelig:', ok.filter(r => r.weak).length); console.log('Fehler:', cnt(no, r => r.error));
    }
    console.log('oefter bei 7:', nur7.length, JSON.stringify(nur7.slice(0, 12))); console.log('oefter bei 8:', nur8.length, JSON.stringify(nur8.slice(0, 12)));
    const both = items.map((x, k) => k).filter(k => A[k].ok && C[k].ok); console.log('beide ok:', both.length, '| anon 7 -> 8:', cnt(both, k => (A[k].anon || '-') + '>' + (C[k].anon || '-')), '| wackelig:', both.filter(k => C[k].weak).length, '| https:', cnt(both, k => A[k].https + '>' + C[k].https), '| zert:', cnt(both, k => A[k].cert + '>' + C[k].cert), '| ms 7/8:', mw(both.map(k => A[k].ms)), mw(both.map(k => C[k].ms)));
    let n = 0; for (const k of both) if (C[k].html === 'bad' && n++ < 6) { const x = items[k]; try { const r = await neu.request(ctx, { ...x, type: C[k].type, user: '', pass: '' }, neu.C.HTML, { to: 8000, maxBody: 3000 }); console.log('veraendert:', x.host, r.code, JSON.stringify(r.body.slice(0, 260))); } catch (e) { console.log('veraendert:', x.host, 'jetzt', neu.fehler(e)); } }
  }
  { // Sind die "wackeligen" wirklich unbrauchbar? Eine Minute spaeter je 4 Abfragen nacheinander
    const R = new Runner(); await R.start({ id: 'w', items: l.map((x, k) => ({ key: 'k' + k, ...x, user: '', pass: '' })), par: 40, opt: { timeout: 8000, anon: true, https: true, tamper: true, rounds: 1 } }); while (R.cur.state === 'run') await new Promise(r => setTimeout(r, 200));
    const g = R.cur.log.filter(e => e.r && e.r.ok).map(e => ({ w: !!e.r.weak, p: Object.assign(neu.px(l[e.i]), { type: e.r.type }), n: 0 })); await new Promise(r => setTimeout(r, 60000));
    await Promise.all(g.map(async q => { for (let i = 0; i < 4; i++) try { const r = await neu.request(ctx, q.p, 'http://example.com/', { to: 10000, maxBody: 5000 }); if (r.code === 200) q.n++; } catch (e) {} }));
    for (const w of [false, true]) { const a = g.filter(q => q.w === w); console.log(`${w ? 'wackelige' : 'stabile'}: ${a.length}, davon spaeter 4 Abfragen beantwortet: im Mittel ${mw(a.map(q => q.n))}, gar keine: ${a.filter(q => !q.n).length}`); } }
  for (const par of [30, 60]) { const t = Date.now(), R = new Runner(); await R.start({ id: 'x', items: l.map((x, k) => ({ key: 'k' + k, ...x, user: '', pass: '' })), par, opt: { timeout: 8000, anon: true, https: true, tamper: true, rounds: 1 } }); let w = 0; while (R.cur.state === 'run') { await new Promise(r => setTimeout(r, 200)); if (R.cur.paused) w++; } console.log(`\nTestlauf mit ${par} gleichzeitig: ${N} in ${((Date.now() - t) / 1000).toFixed(0)} s, ${R.cur.ok} gehen, davon ${R.cur.log.filter(e => e.r && e.r.weak).length} wackelig, Ende: ${R.cur.state}, pausiert ${w * 0.2} s`); }
  process.exit(0);
})().catch(e => { console.log('FEHLER', e); process.exit(1); });
