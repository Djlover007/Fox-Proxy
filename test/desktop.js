'use strict';
// Windows-App (Electron) von aussen bedienen, gegen die Testwelt. Aufruf: DISPLAY=:99 NODE_PATH=<Ordner mit playwright-core> node test/desktop.js
const { _electron } = require('playwright-core'), fs = require('fs'), path = require('path'), cp = require('child_process'), http = require('http');
const W = require('./welt.js'), { st, P } = W, ROOT = path.join(__dirname, '..'), WIN = path.join(ROOT, 'windows'), TMP = require('os').tmpdir(), UD = process.env.UD || path.join(TMP, 'ud8'), SHOTS = process.env.SHOTS || path.join(TMP, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
let DIR = '', bad = 0; const T = (n, c, x) => { console.log((c ? 'ok    ' : 'FEHLT ') + n + (x === undefined ? '' : '  | ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500))); if (!c) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms)), errs = [];
const px = (n, t = 'http', cred = '') => `${t === 'auto' ? '' : t + '://'}${cred ? cred + '@' : ''}127.0.0.1:${P[n] || n}`;
async function launch(keep) {
  if (!keep) fs.rmSync(UD, { recursive: true, force: true });
  fs.mkdirSync(path.join(WIN, 'app'), { recursive: true });
  for (const f of ['index.html', 'qrcode.js']) fs.copyFileSync(path.join(ROOT, f), path.join(WIN, 'app', f));
  const EXE = process.env.FOX_EXE; // fertig gepackte App, sonst Electron aus node_modules
  const app = await _electron.launch({ executablePath: EXE || path.join(WIN, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + UD, '--password-store=basic'].concat(EXE ? [] : [WIN]), env: Object.assign({}, process.env, { NODE_EXTRA_CA_CERTS: W.ca(), http_proxy: '', https_proxy: '', HTTP_PROXY: '', HTTPS_PROXY: '' }) });
  DIR = await app.evaluate(({ app }) => app.getAppPath());
  await app.evaluate(({ safeStorage, Notification }, [dir, C]) => {
    try { safeStorage.setUsePlainTextEncryption(true); } catch (e) {}
    const q = m => process.mainModule.require(m); Object.assign(q(dir + '/core.js').C, C);
    global.NOTES = []; Notification.prototype.show = function () { global.NOTES.push(this.title + ' | ' + this.body); }; Notification.isSupported = () => true;
    const f = global.fetch; global.fetch = (u, o) => (/raw\.githubusercontent\.com/.test(String(u)) ? f('http://localhost:8200/liste', o) : f(u, o));
  }, [DIR, W.dienste()]);
  const w = await app.firstWindow(); w.on('pageerror', e => errs.push(String(e))); w.on('console', m => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) errs.push(m.text()); });
  await w.waitForTimeout(1500);
  const ev = s => w.evaluate(s), until = async (s, ms = 30000) => { const e = Date.now() + ms; while (!(await ev(s))) { if (Date.now() > e) return false; await sleep(80); } return true; };
  return { app, w, ev, until, notes: () => app.evaluate(() => global.NOTES.splice(0)), toast: () => ev("document.querySelector('#toast').textContent") };
}
(async () => {
  await W.start(); let a = await launch(), { app, w, ev, until, notes, toast } = a;
  const txt = () => ev("document.querySelector('#main').innerText");
  // ---- Test ueber die Oberflaeche ----
  await w.fill('#inp', [px('sauber'), px('offen'), px('anonym'), px('werbung'), px('mitm'), px('ohne_https'), px('socks5', 'socks5'), px('socks5_pw', 'socks5', 'bob:geheim'), px('socks4', 'socks4'), px('http_pw', 'http', 'bob:geh%25eim'), px('langsam', 'auto'), px(1)].join('\n'));
  await w.click('[data-act=start]'); await until('!run', 30000); let r = JSON.parse(await ev('JSON.stringify(list)')), by = n => r.find(x => x.port === (P[n] || n));
  T('Test ueber die Oberflaeche', r.filter(x => x.st === 'ok').length === 11 && by(1).st === 'bad', await toast()); T('Ergebnisse stimmen', by('offen').r.anon === 'transparent' && by('anonym').r.anon === 'anonym' && by('werbung').r.html === 'bad' && by('mitm').r.cert === 'bad' && by('langsam').r.type === 'http' && by('sauber').r.kind === 'dc');
  await ev("go('res')"); await w.setViewportSize({ width: 420, height: 900 }).catch(() => {}); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(430, 900)); await sleep(400); await w.screenshot({ path: SHOTS + '/d1.png' });
  await w.click(`[data-q="127.0.0.1:${P.sauber}"]`); await sleep(400); T('Einzelansicht zeigt IP-Art', /IP-Art\s*Rechenzentrum/.test(await ev("$('#sheet').innerText")), (await ev("$('#sheet').innerText")).replace(/\s+/g, ' ').slice(0, 300)); await w.screenshot({ path: SHOTS + '/d2.png' });
  await w.click('[data-act=fav1]'); await ev(`favs.push({type:'http',host:'127.0.0.1',port:${P.langsam},user:'',pass:'',st:'wait',r:null});persist()`);
  await ev('closeSheet()'); await w.click('[data-k=nodc]'); await sleep(200); T('Filter "Kein Rechenzentrum"', (await txt()).includes('0 angezeigt')); await w.click('[data-k=nodc]');
  // ---- Antippen waehrend des Tests ----
  await ev(`list=parse(Array.from({length:900},(_,i)=>['http://','socks5://'][i%2]+'n'+i+'.localhost.de:'+(i%2?${P.socks5}:${P.sauber})).join('\\n')).map(x=>x);0`);
  await app.evaluate((_, d) => { const c = process.mainModule.require(d + '/core.js'), f = c.runTest; global.ALT = f; c.runTest = async (x, a, e) => { await new Promise(r => setTimeout(r, 300 + Math.random() * 500)); return f(x, Object.assign({}, a, { host: '127.0.0.1' }), e); }; }, DIR);
  await ev('set.par=10;resetView();render();startRun(list);0'); await until("list.filter(x=>x.st==='ok').length>12"); await ev("$('#main').scrollTop=document.querySelector('.list').offsetTop-$('#main').offsetTop"); await sleep(200); let hit = 0, down = 0;
  await ev("document.addEventListener('pointerdown',e=>{const b=e.target.closest('.pc');window.DOWN=b?b.dataset.q:''},true)");
  for (let i = 0; i < 44; i++) { // Es zaehlt, ob genau der Proxy aufgeht, auf dem der Finger lag
    const n = i % 4, box = await ev(`(()=>{const b=document.querySelectorAll('.pc')[${n}].getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`); await w.mouse.move(box[0], box[1]); await w.mouse.down(); await sleep(60 + (i % 5) * 60); await w.mouse.up(); await sleep(60);
    const d = await ev('window.DOWN'); if (d) { down++; if (await ev("$('#sheet').classList.contains('open')&&$('#sheet h3').textContent") === d) hit++; } await ev('closeSheet()'); await sleep(330 + (i % 3) * 50);
  }
  T('Antippen waehrend des Tests: jedes Mal der richtige', down > 38 && hit === down && await ev('!!run'), hit + ' von ' + down);
  await ev("document.querySelector('.chips.scroll').scrollLeft=120;$('#fcc').focus();window.FCC=$('#fcc')"); await sleep(2600); T('Auswahlfeld und Filterleiste bleiben beim Aktualisieren stehen', await ev("document.activeElement===window.FCC&&document.contains(window.FCC)&&document.querySelector('.chips.scroll').scrollLeft===120&&!!run"));
  await w.selectOption('#fsort', 'cc'); await sleep(1300); T('Auswahl wirkt', await ev("flt.sort==='cc'&&$('#fsort').value==='cc'")); await w.selectOption('#fsort', 'ping');
  // ---- Fenster zu waehrend des Tests ----
  await notes(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await sleep(600); T('Fenster zu: Test laeuft im Infobereich weiter', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 1 && !BrowserWindow.getAllWindows()[0].isVisible())), await notes());
  await ev('0'); await until('!run', 90000); await sleep(300); let nn = await notes(); T('Mitteilung am Ende', nn.some(x => /^Test fertig \| 900 Proxys gehen, 900 von 900/.test(x)), nn); T('Oberflaeche hat alle Ergebnisse', await ev("list.length===900&&list.every(x=>x.st==='ok')"));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  // ---- Stopp und Offline behalten alte Ergebnisse ----
  await ev('set.par=3;startRun(list);0'); await sleep(1500); await w.click('[data-act=stop]'); await until('!run'); T('Stopp: noch nicht Getestete behalten ihr altes Ergebnis', await ev("list.every(x=>x.st==='ok'&&!x.old)"), await toast());
  st.meAn = st.traceAn = false; await ev('startRun(list);0'); await until('!run', 20000); T('Offline: nichts wird als tot markiert', await ev("list.every(x=>x.st==='ok'&&!x.old)"), await toast()); st.meAn = st.traceAn = true;
  await app.evaluate((_, d) => { process.mainModule.require(d + '/core.js').runTest = global.ALT; }, DIR);
  // ---- Sammeln und Aufraeumen ----
  st.liste = Array.from({ length: 120 }, (_, i) => '127.0.0.1:' + (20000 + i)).concat(['127.0.0.1:' + P.sauber, '127.0.0.1:' + P.anonym, '127.0.0.1:' + P.werbung]).join('\n');
  await ev("set.par=30;free.types={http:1};set.col={n:2,max:0,https:true,fav:true};favs=favs.filter(f=>f.port!==" + P.sauber + ");colSheet()"); await sleep(300); await w.screenshot({ path: SHOTS + '/d3.png' }); await w.click('[data-act=colgo]'); await sleep(500); await until('!run', 30000);
  T('Sammeln: zwei gute gefunden und gemerkt', await ev("list.length===2&&favs.filter(f=>f.grp==='Gesammelt').length===2"), await toast()); T('Ausgetauschte Seite wird nicht gesammelt', await ev(`!list.some(x=>x.port===${P.werbung})`));
  await ev(`favs.filter(f=>f.grp==='Gesammelt').forEach((f,i)=>{f.port=30001+i;if(i)f.note='behalten'});persist();go('fav')`); await sleep(300); await w.click('[data-act=favtest]'); await until('!run'); T('Einmal tot: bleibt noch', await ev("favs.filter(f=>f.grp==='Gesammelt').length===2")); await w.click('[data-act=favtest]'); await until('!run'); T('Zweimal tot: verschwindet, mit Notiz bleibt er', await ev("(g=>g.length===1&&g[0].note==='behalten')(favs.filter(f=>f.grp==='Gesammelt'))"), await toast());
  await w.click('[data-act=favdead]'); await sleep(300); await w.screenshot({ path: SHOTS + '/d4.png' }); await w.click('[data-act=favdead2]'); T('Tote entfernen mit Rueckfrage', await ev("!favs.some(f=>f.st==='bad')"), await toast());
  // ---- Listen-Abo ----
  st.liste = [`127.0.0.1:${P.sauber}`, `127.0.0.1:${P.http_pw}:bob:geh%eim`, '127.0.0.1:30009'].join('\n'); await ev('favs=[];list=[];persist();render()'); await sleep(200); await w.click('[data-act=abosheet]'); await sleep(200); await w.click('[data-act=aboedit]'); await sleep(200);
  await w.fill('#aUrl', 'http://localhost:8200/liste?token=abc'); await w.fill('#aName', 'Anbieter'); await w.click('[data-act=aboset][data-k=http]'); await w.screenshot({ path: SHOTS + '/d5.png' }); await w.click('[data-act=abosave]'); await until('abos.length===1'); T('Abo angelegt, Proxys in eigener Gruppe', await ev("favs.length===3&&favs.every(f=>f.grp==='Anbieter'&&f.abo===abos[0].id)"), await toast());
  await sleep(300); await until('!run'); T('Neue gleich getestet', await ev("favs.map(f=>f.st).join()==='ok,ok,bad'"), await ev('JSON.stringify(favs.map(f=>[f.port,f.st,f.r&&f.r.error]))')); await w.screenshot({ path: SHOTS + '/d6.png' });
  st.liste = JSON.stringify({ results: [{ proxy_address: '127.0.0.1', port: P.sauber }, { ip: '127.0.0.1', port: P.socks5, protocol: 'socks5' }, { host: '127.0.0.1', port: P.socks5_pw, type: 'SOCKS5', username: 'bob', password: 'geheim' }] }); await ev(`favs.find(f=>f.port===${P.http_pw}).note='wichtig';abos[0].last=0;abos[0].tried=0;aboDue();0`); await until('favs.length===4&&!run&&!aboNew.length'); await sleep(600); await until('!run');
  T('Liste (jetzt JSON) neu geladen: neue da, weggefallene weg, mit Notiz bleibt', await ev(`favs.length===4&&!favs.some(f=>f.port===30009)&&favs.find(f=>f.port===${P.http_pw}).abo===''&&favs.filter(f=>f.st==='ok').length===4`), await ev('JSON.stringify(favs.map(f=>[f.type,f.port,f.st,f.grp]))'));
  await ev(`pick('fav',0)&&detail(favs[0],'fav',0)`); await sleep(300); await w.click('[data-act=del1]'); await ev('abos[0].last=0;aboLoad(abos[0]);0'); await sleep(500); T('Von Hand entfernter kommt nicht zurueck', await ev(`!favs.some(f=>f.port===${P.sauber})`)); st.liste = ''; await ev('aboLoad(abos[0]);0'); await sleep(400); T('Leere Liste loescht nichts', await ev("favs.length===3&&abos[0].err==='Keine Proxys in der Liste'"), await ev('abos[0].err'));
  await ev('aboSheet()'); await sleep(200); await w.screenshot({ path: SHOTS + '/d7.png' }); await ev('closeSheet()');
  // ---- PC-Adresse ----
  const curl = u => new Promise(ok => cp.execFile('curl', ['-s', '-m', '8', '--noproxy', '', '-x', 'http://127.0.0.1:8899', u], (e, o) => ok(o || 'ERR')));
  await ev("favs=favs.filter(f=>f.type==='socks5');persist();render()"); await w.click('[data-act=pcsheet]'); await ev("$('#lpSys').checked=false"); await w.click('[data-act=lpgo]'); await sleep(700); T('PC-Adresse laeuft', (await curl('http://localhost:8200/me')).trim() === W.EXIT, await ev('JSON.stringify(lpSt)')); await ev(`favs.push({type:'http',host:'127.0.0.1',port:${P.sauber},user:'',pass:'',st:'ok',r:{ok:true,type:'http',ms:5}});persist()`); await sleep(400); await ev('lpPull()'); await sleep(200); T('Neuer gemerkter Proxy kommt sofort dazu', await ev('lpSt.size===3'), await ev('JSON.stringify(lpSt)')); await ev(`favs.forEach(f=>{if(f.port!==${P.sauber})f.st='bad'});persist()`); await sleep(400); await ev('lpPull()'); await sleep(200); T('Ausgefallene fallen heraus', await ev('lpSt.size===1') && (await curl('http://localhost:8200/me')).trim() === W.EXIT); await ev('closeSheet();P.localStop();lpSt={on:false};0');
  // ---- Waechter ----
  await app.evaluate((_, d) => { const w = process.mainModule.require(d + '/watcher.js'), c = w.check; w.check = (x, l, o) => c(x, l, Object.assign({}, o, { pause: 1500 })); }, DIR);
  await ev(`favs=[{type:'http',port:${P.sauber}},{type:'http',port:${P.anonym}},{type:'http',port:30011,grp:'Gesammelt'}].map(x=>Object.assign({host:'127.0.0.1',user:'',pass:'',st:'ok',t:1,r:{ok:true,type:'http',ms:9}},x));set.watch=true;abos=[];persist();syncWatch(false);render()`); await sleep(500); await notes();
  st.meAn = st.traceAn = st.geoAn = false; await ev('P.watchNow()'); await sleep(3500); nn = await notes(); T('Waechter ohne Internet: kein Fehlalarm', !nn.length && await ev("favs.every(f=>f.st==='ok')"), nn); st.meAn = st.traceAn = st.geoAn = true;
  await ev(`favs[1].port=30012;persist();syncWatch(false)`); await sleep(300); await ev('P.watchNow()'); await sleep(4500); nn = await notes(); T('Waechter meldet echten Ausfall, Gesammelte bleiben still', nn.length === 1 && /Ein gemerkter Proxy geht nicht mehr \| 127\.0\.0\.1:30012/.test(nn[0]), nn); T('Ergebnis kommt in der Oberflaeche an', await ev("favs.map(f=>f.st).join()==='ok,bad,bad'"), await ev("favs.map(f=>f.st).join()")); await w.screenshot({ path: SHOTS + '/d8.png' });
  // ---- Proxy-Browser: WebRTC, Passwort, zwei Sitzungen am selben Server ----
  const page = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>rtc</title><pre id=o></pre><script>const o=document.getElementById('o');(async()=>{const c=[];for(const S of [window]){const p=new S.RTCPeerConnection({iceServers:[{urls:'stun:${host}:8400'}]});p.createDataChannel('x');p.onicecandidate=e=>{if(e.candidate)c.push(e.candidate.candidate)};await p.setLocalDescription(await p.createOffer())}await new Promise(r=>setTimeout(r,2500));o.textContent='fertig '+JSON.stringify(c)})().catch(e=>o.textContent='fertig '+e)</script>`); }); const host = process.env.HOSTIP || Object.values(require('os').networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal).address; await new Promise(k => page.listen(8450, '0.0.0.0', k));
  const auth = []; for (const [port, cr] of [[8451, 'eins:1'], [8451, 'zwei:2']]) if (!auth.length) { const s = http.createServer((q, res) => { const c = q.headers['proxy-authorization']; if (!c) { res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="x"' }); return res.end(); } const who = Buffer.from(c.split(' ')[1], 'base64') + ''; if (/seite/.test(q.url)) { res.setHeader('content-type', 'text/html'); return res.end('<title>x</title>wer=' + who); } res.end(''); }); await new Promise(k => s.listen(port, '0.0.0.0', k)); auth.push(s); }
  const open = async (o, url) => { const n = app.windows().length; await w.evaluate(q => Capacitor.Plugins.Proxy.openBrowser(q), Object.assign({ host: '127.0.0.1' }, o, { url })); for (let i = 0; i < 50 && !app.windows().slice(n).some(x => x.url().startsWith('http')); i++) await sleep(150); return app.windows().slice(n).find(x => x.url().startsWith('http')); };
  const v0 = st.stun; let b = await open({ type: 'http', port: P.sauber }, `http://${host}:8450/`); let o = ''; for (let i = 0; i < 40 && !/fertig/.test(o); i++) { await sleep(200); o = await b.innerText('#o').catch(() => ''); } T('Proxy-Browser: WebRTC verraet keine Adresse', /fertig \[\]/.test(o) && st.stun === v0, { o, stun: st.stun - v0 });
  const b1 = await open({ type: 'http', port: 8451, user: 'eins', pass: '1' }, `http://${host}:8450/seite`), t1 = await b1.innerText('body'), b2 = await open({ type: 'http', port: 8451, user: 'zwei', pass: '2' }, `http://${host}:8450/seite`), t2 = await b2.innerText('body'); T('Zwei Zugaenge am selben Server kommen sich nicht in die Quere', t1.includes('wer=eins:1') && t2.includes('wer=zwei:2'), { t1, t2 });
  T('Keine Fehler in der Oberflaeche', !errs.length, errs);
  // ---- Neustart: alles noch da, auch verschluesselt ----
  await ev('abos=[{id:"a1",name:"Geheim",url:"http://localhost:8200/liste?token=GEHEIMTOKEN",type:"http",every:6,test:false,last:Date.now()}];saveSec("fp-abos",abos);flushAll()'); await sleep(500); await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); a = await launch(true); T('Neustart: Gemerkte und Abos da', await a.ev("favs.length===3&&abos.length===1&&SEC&&!localStorage.getItem('fp-abos')")); await a.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  console.log(bad ? '\n' + bad + ' FEHLER' : '\nalles ok'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('ABBRUCH', e, errs); process.exit(1); });
