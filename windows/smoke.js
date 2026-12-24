'use strict';
// Selbsttest fuer den Build auf echtem Windows (FOX_SMOKE=Ergebnisdatei). Im Alltag inaktiv.
// FOX_SMOKE_HOLD=1: setzt nur den Windows-Proxy und wartet, damit test/absturz.ps1 die App hart beenden kann.
const fs = require('fs'), net = require('net'), http = require('http');
const sys = require('./sysproxy'), core = require('./core');
module.exports = ctx => ctx.app.whenReady().then(async () => {
  const res = {}; let code = 1;
  try {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 100 && !(ctx.win && !ctx.win.webContents.isLoading()); i++) await wait(100);
    await wait(2500);
    const js = c => ctx.win.webContents.executeJavaScript(c);
    res.title = await js('document.title');
    res.ui = await js("!!document.querySelector('#inp')");
    await js("Capacitor.Plugins.Proxy.secSet({key:'smoke',value:'geheim-äöü'})");
    res.sec = (await js("Capacitor.Plugins.Proxy.secGet({key:'smoke'})")).value === 'geheim-äöü';
    // SOCKS5 mit Passwort als Gegenstelle, dahinter eine kleine Webseite
    const web = http.createServer((q, r) => r.end(/geo/.test(q.url) ? '{"query":"203.0.113.9","country":"Testland","countryCode":"DE","hosting":true}' : /ip/.test(q.url) ? '198.51.100.7' : 'ziel ' + q.url)).listen(0, '127.0.0.1'); await wait(100);
    const socks = net.createServer(c => { let st = 0; c.on('error', () => {}); c.on('data', d => {
      if (st === 0) { st = 1; c.write(Buffer.from([5, 2])); }
      else if (st === 1) { st = 2; c.write(Buffer.from([1, d.toString('latin1', 2).startsWith('bob') ? 0 : 1])); }
      else if (st === 2) { st = 3; c.removeAllListeners('data'); c.pause(); const t = net.connect(web.address().port, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(t); t.pipe(c); }); t.on('error', () => {}); }
    }); }).listen(0, '127.0.0.1'); await wait(100);
    const before = JSON.stringify(sys.read());
    const st = await js(`Capacitor.Plugins.Proxy.localStart({port:0,mode:'fail',system:true,pool:[{type:'socks5',host:'127.0.0.1',port:1},{type:'socks5',host:'127.0.0.1',port:${socks.address().port},user:'bob',pass:'x'}]})`);
    const now = sys.read();
    res.sysSet = now.ProxyEnable.data === '1' && now.ProxyServer.data === '127.0.0.1:' + st.port;
    if (process.env.FOX_SMOKE_HOLD) { fs.writeFileSync(ctx.out, JSON.stringify({ pid: process.pid, server: '127.0.0.1:' + st.port })); return; }
    res.via = await new Promise((ok, no) => http.get({ host: '127.0.0.1', port: st.port, path: 'http://test.example/abc', headers: { Host: 'test.example' } }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => ok(b)); }).on('error', no));
    await js('Capacitor.Plugins.Proxy.localStop()');
    res.after = JSON.stringify(sys.read()); res.before = before;
    const a = JSON.parse(res.after), b = JSON.parse(before);
    res.sysBack = ['ProxyServer', 'ProxyOverride', 'AutoConfigURL'].every(k => JSON.stringify(a[k]) === JSON.stringify(b[k])) && (a.ProxyEnable || {}).data === ((b.ProxyEnable || { data: '0' }).data);
    // Testlauf ueber die Oberflaeche, mit eigenen Pruefdiensten
    const W = 'http://127.0.0.1:' + web.address().port; Object.assign(core.C, { GEO: W + '/geo', TRACE: W + '/geo', HTML: W + '/seite', ME: [W + '/ip'], NET: [[W + '/seite', 'ziel /seite']] });
    await js(`set.anon=set.https=false;set.tamper=true;list=parse('socks5://bob:x@127.0.0.1:${socks.address().port}\\nhttp://127.0.0.1:1','auto');startRun(list);0`);
    for (let i = 0; i < 100 && await js('!!run'); i++) await wait(100);
    res.run = await js("list.map(x=>x.st+' '+((x.r||{}).kind||'')+' '+((x.r||{}).html||'')).join()");
    if (res.title === 'Fox Proxy' && res.ui && res.sec && res.sysSet && res.via === 'ziel /abc' && res.sysBack && res.run === 'ok dc ok,bad  ') code = 0;
  } catch (e) { res.err = String((e && e.stack) || e); }
  fs.writeFileSync(ctx.out, JSON.stringify(res, null, 1));
  ctx.app.exit(code);
});
