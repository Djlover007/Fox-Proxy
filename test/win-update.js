'use strict';
// Echtes Update unter Windows: Eine alte Fassung (Version 5) wird installiert, findet das neueste Release auf dem echten
// GitHub, laedt es, installiert es und startet neu. FOX_SETUP = Installer der alten Fassung. Nur fuer den Testrechner.
const { _electron } = require('playwright-core'), cp = require('child_process'), fs = require('fs'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms)), SHOTS = process.env.SHOTS || '.'; fs.mkdirSync(SHOTS, { recursive: true });
let bad = 0; const T = (n, c, x) => { console.log((c ? 'ok    ' : 'FEHLT ') + n + (x === undefined ? '' : '  | ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500))); if (!c) bad++; };
const ps = c => { try { return cp.execFileSync('powershell', ['-NoProfile', '-Command', c]).toString().trim(); } catch (e) { return ''; } };
const PROG = path.join(process.env.LOCALAPPDATA, 'Programs');
const exe = () => (fs.existsSync(PROG) ? fs.readdirSync(PROG) : []).map(d => path.join(PROG, d, 'Fox Proxy.exe')).find(f => fs.existsSync(f)) || '';
const build = () => { const f = exe(); return f ? +(ps(`(Get-Item '${f}').VersionInfo.ProductVersion`).split('.')[1] || 0) : 0; };
const laeuft = () => +ps("@(Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue).Count") || 0;
const bis = async (f, ms, step = 1000) => { const e = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > e) return v; await sleep(step); } };
const oeffne = async () => { const app = await _electron.launch({ executablePath: exe() }), w = await app.firstWindow(); await w.waitForTimeout(1500); return { app, w, ev: s => w.evaluate(s) }; };
(async () => {
  cp.execFileSync(process.env.FOX_SETUP, ['/S']); await bis(() => build() === 5, 60000); T('Version 5 installiert', build() === 5, exe());
  await sleep(4000); ps("Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue | Stop-Process -Force"); await sleep(1500);
  let { w, ev } = await oeffne(); T('laeuft als 5', await ev('Capacitor.Plugins.Updater.info().then(i=>i.versionCode)') === 5);
  await ev("set.timeout=7;saveSet();favs=[{type:'socks5',host:'192.0.2.5',port:1080,user:'bob',pass:'geheim',note:'gekauft',st:'wait',r:null}];persist();flushAll().then(()=>1)");
  let neu = await bis(() => ev("!!upd&&offen('[data-act=\"updgo\"]')&&upd.ver"), 30000); T('Update meldet sich beim Start von selbst', neu > 12, await ev('JSON.stringify(upd)'));
  console.log('  Datei am Release: ' + await ev("P.fetchText({url:GH+REPO+'/releases/latest/download/update-windows.json'}).then(x=>x.text.replace(/\\s+/g,' ').slice(0,300),e=>e.message)") + '\n  Schnittstelle: ' + await ev("fetchT(GA+REPO+'/releases/latest',{cache:'no-store'},12000).then(x=>x.status,e=>e.message)"));
  if (!neu) { await ev('checkUpdate(true)'); neu = await bis(() => ev("!!upd&&offen('[data-act=\"updgo\"]')&&upd.ver"), 20000); T('Suche von Hand', neu > 12, await ev("$('#toast').textContent")); }
  await w.waitForTimeout(500); await w.screenshot({ path: SHOTS + '/win-update.png' }); const t = Date.now(); await w.click('[data-act="updgo"]');
  await bis(() => build() === neu, 240000, 2000); T('Neueste Version geladen und installiert', build() === neu, [build(), Math.round((Date.now() - t) / 1000) + ' s']);
  T('App startet danach von selbst wieder', await bis(() => laeuft() > 0, 40000) > 0); await sleep(4000);
  ps("Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue | Stop-Process -Force"); await sleep(1500);
  ({ w, ev } = await oeffne()); T('Gemerkte Proxys, Passwort und Einstellungen sind noch da', await ev("JSON.stringify([favs.map(f=>[f.port,f.pass,f.note]),set.timeout])") === '[[[1080,"geheim","gekauft"]],7]', await ev("JSON.stringify([favs.map(f=>[f.port,f.pass,f.note]),set.timeout])"));
  await ev('checkUpdate(true)'); T('Neue Version sucht auch', new RegExp('neueste Version .' + neu).test(await ev("$('#toast').textContent")), await ev("$('#toast').textContent")); await w.screenshot({ path: SHOTS + '/win-nachher.png' });
  ps("Get-Process 'Fox Proxy' -ErrorAction SilentlyContinue | Stop-Process -Force"); console.log(bad ? '\n' + bad + ' FEHLER' : '\nalles ok'); process.exit(0);
})().catch(e => { console.error(e); console.log('\nFEHLT abgebrochen'); process.exit(1); });
