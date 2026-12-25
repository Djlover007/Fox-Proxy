'use strict';
// Update-Suche in der Windows-App gegen ein nachgebautes GitHub: Stundenlimit, Datei fehlt, Release noch im Bau, GitHub weg
const { launch, T, sleep, errs, SHOTS, ende } = require('./app.js'), W = require('./welt.js'), G = require('./github.js');
(async () => {
  await W.start(); await G.start();
  const { app, w, ev, until, toast } = await launch(); await sleep(3500); // die Suche beim Start ist dann vorbei (Testfassung kennt ihr Repo nicht)
  await ev("GH='http://127.0.0.1:8600/gh/';GA='http://127.0.0.1:8600/api/';REPO='Djlover007/Fox-Proxy';appVer={code:13,name:'1.13'};localStorage.removeItem('fp-upd-t');1");
  const zeit = () => ev("Number(localStorage.getItem('fp-upd-t')||0)");
  /** Suchen wie ueber Einstellungen > App-Update; liefert, was danach zu sehen ist */
  const suche = async (o, was = 'true') => { G.reset(o); await ev("closeSheet();upd=null;$('#toast').classList.remove('on');1"); const t = Date.now(); await ev(`checkUpdate(${was}).then(()=>1)`); return { ms: Date.now() - t, sheet: await ev("$('#sheet').classList.contains('open')?$('#sheet').innerText.replace(/\\s+/g,' '):''"), toast: await ev("$('#toast').classList.contains('on')?$('#toast').textContent:''"), upd: await ev('JSON.stringify(upd)') }; };
  const EXE = 'http://127.0.0.1:8600/gh/Djlover007/Fox-Proxy/releases/download/build-900/FoxProxy-Setup.exe', neu = r => /Neues Update bereit Version 900 Installiert: 13/.test(r.sheet) && JSON.parse(r.upd).url === EXE && !r.toast;
  let r = await suche({ api: 'limit' }); T('Stundenlimit erreicht: Datei am Release springt ein', neu(r) && /Neu aus der Datei Umlaute: äöüß „ja“/.test(r.sheet) && /4,2 MB/.test(r.sheet), r); await w.screenshot({ path: SHOTS + '/upd-gefunden.png' });
  T('Suche ist gemerkt', Date.now() - await zeit() < 5000); await ev("localStorage.removeItem('fp-upd-t')");
  r = await suche({ api: 'stumm' }); T('Schnittstelle antwortet nie: trotzdem sofort da', neu(r) && r.ms < 2500, r.ms);
  r = await suche({ datei: false }); T('Datei fehlt: Schnittstelle springt ein', neu(r) && /Neu aus der Schnittstelle Zweiter Punkt/.test(r.sheet), r);
  r = await suche({ datei: '<html>Wartung</html>' }); T('Datei unlesbar: Schnittstelle springt ein', neu(r) && /Schnittstelle/.test(r.sheet), r.sheet);
  r = await suche({ datei: '{"version":901,"file":"../../fremd/x.exe","size":1,"notes":[]}' }); T('Fremder Pfad in der Datei wird nicht genommen', neu(r) && /Schnittstelle/.test(r.sheet), r.upd);
  r = await suche({ datei: '{"version":900,"file":"FoxProxy.apk","size":1,"notes":[]}' }); T('Falsche Art von Datei wird nicht genommen', neu(r) && /Schnittstelle/.test(r.sheet), r.upd);
  await ev("localStorage.removeItem('fp-upd-t')");
  for (const [n, fertig] of [['noch gar keine Datei', null], ['Datei laedt noch hoch', false]]) { r = await suche({ datei: false, fertig }); T('Release noch im Bau (' + n + ')', r.toast === 'Version 900 wird gerade noch gebaut. Versuch es in ein paar Minuten nochmal.' && !r.sheet, r); }
  await w.screenshot({ path: SHOTS + '/upd-bau.png' });
  r = await suche({ datei: false, api: 'limit' }); T('Beides geht nicht: klare Meldung', /^GitHub antwortet gerade nicht\. .*VPN.*\(Seite antwortet mit 404, GitHub 403\)$/.test(r.toast) && !r.sheet, r.toast); await w.screenshot({ path: SHOTS + '/upd-fehler.png' });
  T('Fehlgeschlagene Suche wird nicht gemerkt, der naechste Start sucht nochmal', await zeit() === 0, await zeit());
  r = await suche({ datei: false, api: 'limit' }, 'false'); T('Von selbst gesucht: kein Fehler auf dem Bildschirm', !r.toast && !r.sheet, r);
  r = await suche({ ver: 13 }); T('Neueste Version', r.toast === 'Du hast die neueste Version (13).' && !r.sheet && await zeit() > 0, r.toast);
  r = await suche({ ver: 13 }, 'false'); T('Von selbst gesucht und nichts Neues: bleibt still', !r.toast && !r.sheet, r);
  r = await suche({}, 'false'); T('Von selbst gesucht und Neues da: Blatt geht auf', neu(r), r);
  G.reset(); await ev('closeSheet();upd=null;1'); await ev("openSheet('<h3>Eigenes Blatt</h3><input id=\"probe\" value=\"halb getippt\">');checkUpdate(false).then(()=>1)");
  T('Offenes Blatt bleibt, Hinweis unten', await ev("$('#probe')&&$('#probe').value") === 'halb getippt' && /^Version 900 ist da\. .*App-Update/.test(await toast()), await toast());
  await ev("$('#toast').textContent='';updateSheet();checkUpdate(false).then(()=>1)"); T('Update-Blatt schon offen: kein doppelter Hinweis', !(await toast()) && await ev("offen('[data-act=\"updgo\"]')"), await toast());
  await ev("closeSheet();settingsSheet().then(()=>1)"); T('In den Einstellungen steht die neue Version', await ev("/Version 13 · Tippen zum Prüfen · Neu: 900/.test($('#sheet').innerText)")); await w.screenshot({ path: SHOTS + '/upd-einst.png' });
  G.reset({ api: 'stumm' }); T('Zeitlimit beim Warten', await ev("fetchT(GA+REPO+'/releases/latest',{cache:'no-store'},700).then(()=>'?',e=>e.message)") === 'Zeitüberschreitung');
  await ev('window.AC=AbortController;delete window.AbortController;1'); T('Handy ohne AbortController: Zeitlimit', await ev("typeof AbortController==='undefined'") && await ev("fetchT(GA+REPO+'/releases/latest',{cache:'no-store'},700).then(()=>'?',e=>e.message)") === 'Zeitüberschreitung');
  r = await suche({ datei: false }); T('... und Suche ueber die Schnittstelle', neu(r), r); r = await suche({ api: 'limit' }); T('... und ueber die Datei', neu(r), r); await ev('window.AbortController=AC;1');
  await G.aus(); r = await suche({}); T('GitHub ganz weg: klare Meldung', /^GitHub antwortet gerade nicht\./.test(r.toast) && r.ms < 15000, [r.ms, r.toast]);
  T('Download gesperrt: Hinweis auf VPN', await ev("(async()=>{const alt=plug;plug=n=>n==='Updater'?{addListener(){},download:async()=>{throw new Error('Download ging nicht (429)')}}:alt(n);upd={ver:900,url:'https://x',size:1,done:false,notes:[]};await doUpdate();plug=alt;return $('#toast').textContent})()") === 'GitHub lässt den Download über deine Internet-Adresse gerade nicht zu. Schalte ein VPN kurz aus oder versuch es später nochmal.', await toast());
  T('Keine Fehler in der Oberflaeche', !errs.length, errs); await app.close(); ende();
})().catch(e => { console.error(e); process.exit(1); });
