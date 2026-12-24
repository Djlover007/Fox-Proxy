'use strict';
// Prueftechnik und Testlauf (Windows/Node) gegen die Testwelt
const W = require('./welt.js'), core = require('../windows/core.js'), Runner = require('../windows/runner.js'), { st, P } = W;
let bad = 0; const T = (n, c, x) => { console.log((c ? 'ok    ' : 'FEHLT ') + n + (x === undefined ? '' : '  | ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 420))); if (!c) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const px = (n, type = 'http', user = '', pass = '') => ({ key: n, type, host: '127.0.0.1', port: P[n] || n, user, pass });
const ALL = { timeout: 3000, anon: true, https: true, tamper: true, rounds: 1 };
(async () => {
  await W.start(); Object.assign(core.C, W.dienste());
  const env = await core.environment(new core.Ctx());
  T('eigene Verbindung erkannt', env.online && env.ip === W.OWN && env.html.includes('Success'), { ip: env.ip, ips: env.ips });
  const t = async (p, o) => { const t0 = Date.now(), r = await core.runTest(new core.Ctx(), Object.assign({}, ALL, p, o), (o && o.env) || env); r.sek = (Date.now() - t0) / 1000; return r; };
  let r = await t(px('sauber')); T('sauberer HTTP-Proxy', r.ok && r.anon === 'elite' && r.https && r.cert === 'ok' && r.html === 'ok' && r.ip === W.EXIT && r.country === 'Deutschland' && r.kind === 'dc' && r.known, r);
  r = await t(px('anonym')); T('Proxy mit Via-Kopfzeile ist nur anonym (Version 7: Elite)', r.anon === 'anonym' && !r.fwd, r.anon);
  r = await t(px('offen')); T('durchsichtiger Proxy erkannt', r.anon === 'transparent', r.anon);
  r = await t(px('offen'), { env: { ips: [], html: env.html, tls: true } }); T('eigene IP unbekannt: kein Urteil statt "Anonym"', r.ok && !r.anon && r.anonWhy === 'ip', { anon: r.anon, why: r.anonWhy });
  { const alt = { ips: ['198.51.100.99'], html: '', tls: true, at: 0 }; alt.refresh = async () => { alt.ips.push(W.OWN); }; r = await t(px('offen'), { env: alt }); T('eigene IP hat gewechselt: fragt nach und erkennt es', r.anon === 'transparent', r.anon); }
  r = await t(px('fremd')); T('fremde weitergegebene IP wird genannt', r.anon === 'anonym' && r.fwd === '192.0.2.77', { anon: r.anon, fwd: r.fwd });
  st.judgeAn = false; r = await t(px('offen')); T('erster Kopfzeilen-Dienst weg: Ersatz erkennt es auch', r.anon === 'transparent', r.anon); r = await t(px('anonym')); T('... auch Via', r.anon === 'anonym', r.anon); st.judgeAn = true;
  r = await t(px('werbung')); T('eingebaute Werbung erkannt', r.html === 'bad', r.html);
  st.html = '<html><script src=/s.js></script>Neue Fassung der Seite</html>'; const env2 = await core.environment(new core.Ctx()); r = await t(px('sauber'), { env: env2 }); T('Seite wurde umgebaut: kein falscher Alarm', r.html === 'ok', r.html); st.html = '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>\n';
  r = await t(px('mitm')); T('gefaelschtes Zertifikat erkannt', r.cert === 'bad' && r.https === false, { cert: r.cert, https: r.https });
  r = await t(px('mitm'), { env: Object.assign({}, env, { tls: false }) }); T('Zertifikate stimmen schon ohne Proxy nicht: kein Urteil', r.cert === undefined, r.cert);
  r = await t(px('ohne_https')); T('ohne HTTPS', r.ok && r.https === false && !r.cert, { https: r.https, cert: r.cert });
  r = await t(px('umleitung')); T('Umleitung statt Antwort', !r.ok && /302/.test(r.error), r.error);
  r = await t(px('http_pw', 'http', 'bob', 'geh%eim')); T('HTTP mit Passwort', r.ok && r.https, r.anon);
  r = await t(px('http_pw')); T('HTTP ohne Passwort', !r.ok && /Passwort/.test(r.error) && r.sek < 1, { e: r.error, sek: r.sek });
  r = await t(px('socks5', 'socks5')); T('SOCKS5', r.ok && r.anon === 'elite' && r.https && r.html === 'ok', r.anon);
  r = await t(px('socks5_pw', 'socks5', 'bob', 'geheim')); T('SOCKS5 mit Passwort', r.ok);
  r = await t(px('socks5_pw', 'socks5', 'bob', 'falsch')); T('SOCKS5 falsches Passwort', !r.ok && /Anmeldung abgelehnt/.test(r.error), r.error);
  r = await t(px('socks4', 'socks4')); T('SOCKS4', r.ok && r.type === 'socks4');
  for (const [n, ty] of [['sauber', 'http'], ['socks5', 'socks5'], ['socks4', 'socks4']]) { r = await t(px(n, 'auto')); T('Auto erkennt ' + ty, r.ok && r.type === ty && r.sek < 2, { typ: r.type, sek: r.sek, e: r.error }); }
  r = await t(px('http_pw', 'auto')); T('Auto: sagt, dass ein Passwort fehlt', /Passwort/.test(r.error || ''), r.error);
  r = await t(px('stumm', 'auto')); T('Auto bei stummem Proxy: kaum laenger als ein Zeitlimit', !r.ok && r.sek < 4.8, { sek: r.sek, e: r.error });
  r = await t(px('einzeln', 'auto'), { anon: false, https: false, tamper: false }); T('Auto: Proxy laesst nur eine Verbindung zu (SOCKS4)', r.ok && r.type === 'socks4', { typ: r.type, sek: r.sek, e: r.error }); r = await t(px('einzeln_h', 'auto'), { anon: false, https: false, tamper: false }); T('... (HTTP, antwortet langsam)', r.ok && r.type === 'http', { typ: r.type, sek: r.sek, e: r.error });
  r = await t(px('tropf')); T('Tropf-Proxy endet am Zeitlimit', !r.ok && r.sek < 3.6, { sek: r.sek, e: r.error });
  r = await t(px('zu', 'auto')); T('Verbindung sofort zu', !r.ok, r.error); r = await t(px(1)); T('Port geschlossen', r.error === 'Verbindung abgelehnt', r.error);
  st.geoAn = false; for (const [n, ty] of [['sauber', 'http'], ['socks5', 'socks5'], ['socks4', 'socks4']]) { r = await t(px(n, ty)); T('ip-api faellt aus: ' + ty + ' gilt trotzdem', r.ok && r.cc === 'NL' && r.ip === W.EXIT, { ok: r.ok, cc: r.cc, sek: r.sek, e: r.error }); }
  st.geoAn = null; core.C.GAP = 800; r = await t(px('socks5', 'socks5')); T('ip-api haengt nur: Ersatz springt ein', r.ok && r.cc === 'NL', { ok: r.ok, sek: r.sek }); st.geoAn = true; core.C.GAP = 2500;
  r = await t(px('langsam'), { rounds: 3, timeout: 8000, sites: [{ name: 'a', url: 'http://localhost:8200/seite' }, { name: 'b', url: 'http://localhost:8200/nix' }], target: 'http://localhost:8200/seite' }); T('langsamer Proxy, 3 Durchlaeufe, alles zusammen', r.ok && r.rel === '3/3' && r.sites[0].ok && !r.sites[1].ok && r.target.code === 200, { sek: r.sek, ms: r.ms, sites: r.sites });
  r = await t(px('sauber'), { speed: true }); T('Tempo', r.speed.ok && r.speed.bytes === 1000000, r.speed); r = await t(px('ohne_https'), { speed: true }); T('Tempo ohne HTTPS', r.speed.ok, r.speed);
  { const c = new core.Ctx(), p = core.runTest(c, Object.assign({}, ALL, px('langsam')), env); setTimeout(() => c.stop(), 200); const a = await t(px('langsam')); r = await p; T('Abbruch trifft nur den eigenen Test', r.off && a.ok, { a: r.error, b: a.ok }); T('... und raeumt alles auf', c.socks.size === 0 && c.kids.size === 0, [c.socks.size, c.kids.size]); }

  // ---- Testlauf ----
  const ev = []; const R = new Runner(e => ev.push(JSON.parse(JSON.stringify(e)))); const wait = async (f, ms = 30000) => { const e = Date.now() + ms; while (!f()) { if (Date.now() > e) return false; await sleep(40); } return true; };
  const viele = Array.from({ length: 60 }, (_, i) => Object.assign(px(['sauber', 'socks5', 'offen', 1][i % 4], ['http', 'socks5', 'http', 'http'][i % 4]), { key: 'p' + i }));
  let a = await R.start({ id: 'L1', items: viele, opt: ALL, par: 20 }); T('Lauf startet', a.ok && a.ip === W.OWN, a); await wait(() => R.cur.state !== 'run');
  const sum = {}; ev.forEach(e => e.res.forEach(x => sum[x.k] = x.r)); T('Lauf: jedes Ergebnis genau einmal gemeldet', Object.keys(sum).length === 60 && ev.reduce((n, e) => n + e.res.length, 0) === 60 && ev.at(-1).state === 'end' && ev.at(-1).ok === 45 && ev.at(-1).bad === 15, { ev: ev.length, ok: ev.at(-1).ok, bad: ev.at(-1).bad });
  T('Stand laesst sich nachholen', R.status(0).res.length === 60 && R.status(50).res.length === 10 && R.status(50).from === 50);
  ev.length = 0; await R.start({ id: 'L2', items: viele, opt: ALL, par: 4, goal: { n: 5, max: 3000, https: true } }); await wait(() => R.cur.state !== 'run'); T('Sammeln hoert beim Ziel auf', ev.at(-1).state === 'end' && ev.at(-1).hits === 5 && ev.at(-1).done < 60, { hits: ev.at(-1).hits, done: ev.at(-1).done }); T('... und nennt die Funde mit Adresse', ev.flatMap(e => e.res).filter(x => x.it).length === 5 && ev.flatMap(e => e.res).find(x => x.it).it.port > 0);
  ev.length = 0; await R.start({ id: 'L3', items: viele.map(x => ({ ...x, port: P.langsam, type: 'http' })), opt: ALL, par: 5 }); await sleep(1500); R.stop(); T('Stopp', ev.at(-1).state === 'stop' && R.cur.act.size === 0, ev.at(-1).done);
  st.meAn = false; st.traceAn = false; a = await R.start({ id: 'L4', items: viele, opt: ALL }); T('Offline: Lauf startet gar nicht erst', a.offline === true, a); st.meAn = st.traceAn = true;
  // Internet faellt mitten im Lauf aus: Proxys antworten nicht mehr, danach geht es weiter
  ev.length = 0; await R.start({ id: 'L5', items: viele.slice(0, 40).map(x => ({ ...x, port: P.langsam, type: 'http' })), opt: ALL, par: 4 }); const c = R.cur; clearInterval(c.pulse); await sleep(1500); const vor = c.ok;
  c.lastOk = Date.now(); c.lastGood = 0; st.meAn = st.geoAn = st.traceAn = false; await sleep(3500); const tot = c.bad; c.lastGood = 0; await R.pulse(c); await sleep(450); T('Internet weg: Fehlschlaege werden zurueckgenommen', tot > 0 && c.paused && c.bad === 0 && ev.some(e => e.res.some(x => x.back)), { vorherOk: vor, tot, danach: c.bad });
  st.meAn = st.geoAn = st.traceAn = true; await sleep(300); await R.pulse(c); T('Internet wieder da: Lauf geht weiter', !c.paused); await wait(() => c.state !== 'run', 60000); const e2 = {}; ev.forEach(e => e.res.forEach(x => e2[x.k] = x.back ? null : x.r)); T('... und am Ende sind alle richtig', ev.at(-1).ok === 40 && ev.at(-1).bad === 0 && Object.values(e2).every(x => x && x.ok), { ok: ev.at(-1).ok, bad: ev.at(-1).bad });
  console.log(bad ? '\n' + bad + ' FEHLER' : '\nalles ok'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('ABBRUCH', e); process.exit(1); });
