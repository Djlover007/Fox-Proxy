'use strict';
// Anbieter „Plain Proxies“ in der echten App durchspielen, gegen die nachgebaute Schnittstelle aus anbieter.js
const fs = require('fs'), path = require('path');
const W = require('./welt.js'), A = require('./anbieter.js'), { launch, T, sleep, errs, SHOTS, TMP, UD, ende } = require('./app.js'), pl = A.st;
(async () => {
  await W.start(); await A.start(); const a = await launch(), { app, w, ev, until, notes, toast } = a;
  const sheet = () => ev("$('#sheet').innerText.replace(/\\s+/g,' ')"), liste = () => ev('JSON.stringify(favs.map(f=>[f.type,f.host,f.port,f.user,f.pass,f.st,f.exp||"",f.expA||0,f.note||"",f.plan&&f.plan.slice(0,4)]))').then(JSON.parse);
  const ruhe = async () => { await sleep(300); await until('!run&&!aboNew.length', 40000); await sleep(200); };
  const gen = () => pl.calls.filter(x => /generate/.test(x)).length;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(430, 900)); await sleep(300);
  T('Echte Adresse eingebaut', await ev("PLAIN.api==='https://dashboard.plainproxies.com/api/user'&&PLAIN.keys==='https://dashboard.plainproxies.com/account/api-keys'"));
  await ev(`PLAIN.api='${A.base()}/api/user';set.autoUpd=false;saveSet();go('fav')`); await sleep(300); await w.screenshot({ path: SHOTS + '/p1.png' });
  // ---- Verbinden
  await w.click('[data-act=aboadd]'); await sleep(350); await w.screenshot({ path: SHOTS + '/p2.png' }); await w.click('[data-act=plainnew]'); await sleep(350); await w.screenshot({ path: SHOTS + '/p3.png' });
  await w.click('[data-act=plaingo]'); T('Ohne Schluessel geht es nicht weiter', /erst den Schlüssel einfügen/.test(await toast()), await toast());
  await w.fill('#pKey', 'falscher-schluessel'); await w.click('[data-act=plaingo]'); await sleep(500); T('Falscher Schluessel: klare Meldung', /Schlüssel stimmt nicht/.test(await toast()) && await ev('abos.length===0'), await toast());
  await app.evaluate(({ clipboard }, k) => clipboard.writeText('  ' + k + '\n'), A.KEY); await w.click('[data-act=plainpaste]'); await sleep(300); T('Schluessel aus der Zwischenablage', await ev("$('#pKey').value") === A.KEY);
  await w.click('[data-act=plaingo]'); await until("!!document.querySelector('[data-act=plainsave]')"); await sleep(300); let s = await sheet(); await w.screenshot({ path: SHOTS + '/p4.png' });
  T('Aktive Tarife mit Ablauf und Rest', /ISP Dedicated noch 23 Tage/.test(s) && /Residential noch 5 Tage · noch 4,3 von 10 GB/.test(s) && /Unlimited Residential/.test(s) && !/Datacenter/.test(s), s.slice(0, 260));
  await w.click('[data-act=plainset][data-g=ses][data-k=rotating]'); T('Bei wechselnder IP gibt es nur einen, Anzahl verschwindet', await ev("$('#pN').hidden")); await w.click('[data-act=plainset][data-g=ses][data-k=sticky]'); await w.click('[data-act=plainset][data-g=n][data-k="5"]');
  await w.click('[data-act=plainsave]'); await until('abos.length===1', 15000); T('Verbunden', await ev("abos[0].name==='Plain Proxies'&&tab==='fav'&&favG==='Plain Proxies'"), await toast()); await ruhe(); await sleep(400); await w.screenshot({ path: SHOTS + '/p5.png' });
  let l = await liste(); const t = p => l.filter(x => x[9] === p);
  T('3 eigene IPs, 5 Residential, 5 Unlimited', t('1111').length === 3 && t('2222').length === 5 && t('4444').length === 5 && l.length === 13, l.map(x => x[2] + ' ' + x[3]));
  T('Alle funktionieren', l.every(x => x[5] === 'ok'), l.filter(x => x[5] !== 'ok')); T('Sitzungen sind verschieden und stehen in der Liste', new Set(t('2222').map(x => x[3])).size === 5 && /#\d{6}/.test(await ev("document.querySelector('#main').innerText")));
  T('Ablauf kommt vom Tarif', t('1111').every(x => x[6] === A.day(23) && x[7] === 1) && t('2222').every(x => x[6] === A.day(5))); T('Eine Erinnerung je Tarif statt 13', await ev('expList().length===3'), await ev('JSON.stringify(expList())'));
  T('Zu lange Sitzung: zweiter Versuch ohne Dauer', gen() === 2, pl.calls);
  // ---- Abgleichen erzeugt nichts Neues
  const vor = JSON.stringify(l.map(x => x[3])); await ev('abos[0].last=0;aboDue();0'); await sleep(900); l = await liste(); T('Abgleichen laesst die Proxys in Ruhe', JSON.stringify(l.map(x => x[3])) === vor && gen() === 2 && l.every(x => x[5] === 'ok'));
  // ---- IP getauscht, Passwort geaendert, Tarif verlaengert
  pl.ips[1] = Object.assign({}, pl.ips[1], { port: A.PORT.http + 4, http_port: A.PORT.http + 4 }); pl.plans[1].pw = 'neugeheim'; pl.plans[0].expires_at = A.day(40) + 'T00:00:00Z'; await ev("favs.find(f=>f.user.startsWith('pp-res1')).note='mein bester';persist();aboLoad(abos[0]).then(r=>{window.R=r;aboTest()});0"); await sleep(800); await ruhe(); l = await liste();
  T('Getauschte IP: neue da, alte weg', t('1111').some(x => x[2] === A.PORT.http + 4) && !t('1111').some(x => x[2] === A.PORT.http + 2) && t('1111').length === 3); T('Neues Passwort: neue Sitzungen, die mit Notiz bleibt', t('2222').filter(x => x[4] === 'neugeheim').length === 5 && l.some(x => x[8] === 'mein bester' && x[4] === 'resgeheim'), t('2222')); T('Verlaengerter Tarif: neues Datum', t('1111').every(x => x[6] === A.day(40)));
  // ---- Neue holen
  await ev('aboSheet()'); await sleep(350); s = await sheet(); await w.screenshot({ path: SHOTS + '/p6.png' }); const alt = t('2222').filter(x => x[4] === 'neugeheim').map(x => x[3]); await w.click('[data-act=aboload]'); await sleep(1200); await ruhe(); l = await liste(); T('Neue holen tauscht die Sitzungen', t('2222').filter(x => x[4] === 'neugeheim').length === 5 && !t('2222').some(x => alt.includes(x[3])) && l.every(x => x[5] === 'ok' || x[8]), await toast());
  // ---- Ein Tarif streikt, einer laeuft ab
  pl.kaputt = 'residential'; await ev('aboLoad(abos[0],true).then(r=>{window.R=r});0'); await sleep(900); l = await liste(); T('Ein Tarif streikt: die anderen laden, seine Proxys bleiben', t('2222').filter(x => x[4] === 'neugeheim').length === 5 && await ev("/^Residential: Plain Proxies hat gerade eine Störung/.test(abos[0].warn)&&!abos[0].err"), await ev('abos[0].warn')); pl.kaputt = '';
  pl.plans[1].status = 'expired'; await ev('aboLoad(abos[0]);0'); await sleep(700); await ruhe(); l = await liste(); T('Abgelaufener Tarif: Proxys weg, die mit Notiz bleibt', !l.some(x => x[4] === 'neugeheim') && l.some(x => x[8] === 'mein bester') && t('1111').length === 3); pl.plans[1].status = 'active';
  // ---- Stoerung, Limit, Schluessel geloescht: nichts geht verloren
  const n0 = l.length; for (const [name, tun, re] of [['Stoerung', () => { pl.kaputt = '500'; }, /Störung \(500\)/], ['Schluessel geloescht', () => { pl.kaputt = ''; pl.key = 'anderer'; }, /Schlüssel stimmt nicht/]]) { tun(); await ev('aboLoad(abos[0]);0'); await sleep(500); T(name + ': Meldung da, Proxys bleiben', re.test(await ev('abos[0].err')) && await ev('favs.length') === n0, await ev('abos[0].err')); }
  await ev('aboSheet()'); await sleep(350); await w.screenshot({ path: SHOTS + '/p7.png' }); pl.key = A.KEY; pl.gen = 0; pl.limit = 0;
  // ---- Aendern: SOCKS5, anderes Land, nur ein Tarif
  await w.click('[data-act=plainedit]'); await sleep(350); await w.click('[data-act=plainset][data-g=prot][data-k=socks5]'); await w.click('[data-act=plainset][data-g=cc][data-k=DE]'); await w.click('[data-act=plainset][data-g=n][data-k="1"]'); await ev(`document.querySelector('[data-plan="44444444-4444-4444-8444-444444444444"]').click()`); await w.screenshot({ path: SHOTS + '/p8.png' }); await w.click('[data-act=plainsave]'); await until("!$('#sheet').classList.contains('open')", 9000); await ruhe(); l = await liste();
  T('Umgestellt auf SOCKS5, Land DE, ohne Unlimited', t('1111').length === 1 && t('1111')[0][0] === 'socks5' && t('2222').filter(x => /country-de/.test(x[3]) && x[0] === 'socks5').length === 1 && !t('4444').length, l.map(x => x.slice(0, 6))); T('... und sie gehen', l.filter(x => !x[8]).every(x => x[5] === 'ok'), l);
  pl.plans.push({ uuid: '55555555-5555-4555-8555-555555555555', name: 'pp-dc2', type: 'datacenter', status: 'active', expires_at: null, pw: 'dc2', cc: ['US'] }); await ev('aboLoad(abos[0]);0'); await sleep(700); T('Land gibt es im Tarif nicht: Grund steht da', /Datacenter \(…-dc2\)|Datacenter \(…/.test(await ev('abos[0].warn')) && /country is not available/.test(await ev('abos[0].warn')), await ev('abos[0].warn')); pl.plans.pop();
  // ---- Link statt Schluessel eingetippt
  await ev("closeSheet();aboEdit('','https://dashboard.plainproxies.com/')"); await sleep(300); await w.click('[data-act=abosave]'); await sleep(300); T('Adresse von Plain Proxies als Link: fuehrt zum Schluessel', await ev("!!$('#pKey')")); await ev("closeSheet();addText('https://dashboard.plainproxies.com/')"); await sleep(200); T('Adresse eingefuegt: auch', await ev("!!$('#pKey')")); await ev("closeSheet();handleShared('dashboard.plainproxies.com')"); await sleep(200); T('Adresse geteilt: auch', await ev("!!$('#pKey')")); await ev('closeSheet()');
  // ---- Schluessel nirgends lesbar, Sicherung
  await ev('flushAll()'); await sleep(600); T('Schluessel steht nicht im normalen Speicher der Seite', !(await ev('JSON.stringify(localStorage)')).includes('FUCHSGEHEIM'));
  { const f = path.join(TMP, 'fox-bak9.json'); fs.rmSync(f, { force: true }); await app.evaluate(({ dialog }, q) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: q }); }, f);
    for (const pw of ['', 'hallo']) { await ev('bakSheet()'); await w.fill('#bPw', pw); await w.click('[data-act=bakgo]'); await sleep(1500); const x = fs.readFileSync(f, 'utf8'); T('Sicherung ' + (pw ? 'mit' : 'ohne') + ' Passwort: Schluessel nicht lesbar', !/FUCHSGEHEIM|geheim/.test(x)); }
    const v = await ev('JSON.stringify(favs.map(f=>[f.user,f.pass,f.plan||"",f.exp||"",f.expA||0]).sort())'), g = gen(); await ev('favs=[];abos=[];persist();saveSec("fp-abos",abos);render()'); await ev(`bakRead(${JSON.stringify(fs.readFileSync(f, 'utf8'))})`); await sleep(300); await w.fill('#bPw2', 'hallo'); await w.click('[data-act=bakopen]'); await until('abos.length===1&&!!abos[0].last', 9000); await sleep(300); const nn = await ev('JSON.stringify(favs.map(f=>[f.user,f.pass,f.plan||"",f.exp||"",f.expA||0]).sort())');
    T('Zurueckgeholt: Konto und dieselben Proxys, nichts neu erzeugt', nn === v && gen() === g && await ev("abos[0].kind==='plain'&&abos[0].opt.prot==='socks5'"), { v, nn }); }
  // ---- Entfernen
  await ruhe(); await ev("aboDel(abos[0].id)"); await sleep(300); await w.screenshot({ path: SHOTS + '/p9.png' }); await w.click('[data-act=abodel2][data-g=weg]'); await sleep(400); T('Entfernt: nur der mit Notiz bleibt', await ev("abos.length===0&&favs.length===1&&favs[0].note==='mein bester'"), await toast());
  T('Keine Fehler in der Oberflaeche', !errs.length, errs); await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); ende();
})().catch(e => { console.log('ABBRUCH', e, errs); process.exit(1); });
