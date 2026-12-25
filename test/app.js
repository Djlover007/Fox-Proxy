'use strict';
// Startet die Windows-App (Electron) gegen die Testwelt und gibt Griffe heraus, um sie zu bedienen
const { _electron } = require('playwright-core'), fs = require('fs'), path = require('path'), cp = require('child_process'), http = require('http');
const W = require('./welt.js'), { st, P } = W, ROOT = path.join(__dirname, '..'), WIN = path.join(ROOT, 'windows'), TMP = require('os').tmpdir(), UD = process.env.UD || path.join(TMP, 'ud8'), SHOTS = process.env.SHOTS || path.join(TMP, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
let bad = 0; const T = (n, c, x) => { console.log((c ? 'ok    ' : 'FEHLT ') + n + (x === undefined ? '' : '  | ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500))); if (!c) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms)), errs = [];
const px = (n, t = 'http', cred = '') => `${t === 'auto' ? '' : t + '://'}${cred ? cred + '@' : ''}127.0.0.1:${P[n] || n}`;
async function launch(keep) {
  if (!keep) fs.rmSync(UD, { recursive: true, force: true });
  fs.mkdirSync(path.join(WIN, 'app'), { recursive: true });
  for (const f of ['index.html', 'qrcode.js', 'finder.js', 'anbieter.js']) fs.copyFileSync(path.join(ROOT, f), path.join(WIN, 'app', f));
  const EXE = process.env.FOX_EXE; // fertig gepackte App, sonst Electron aus node_modules
  // Unter Linux gibt es hier keinen Schluesselbund: Speicher ohne echte Verschluesselung, bevor die App ihn das erste Mal liest
  fs.writeFileSync(path.join(WIN, 'app', 'start-test.js'), "const { app, safeStorage } = require('electron'); app.whenReady().then(() => safeStorage.setUsePlainTextEncryption(true)); require('../main.js');\n");
  const app = await _electron.launch({ executablePath: EXE || path.join(WIN, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + UD, '--password-store=basic'].concat(EXE ? [] : [path.join(WIN, 'app', 'start-test.js')]), env: Object.assign({}, process.env, { NODE_EXTRA_CA_CERTS: W.ca(), http_proxy: '', https_proxy: '', HTTP_PROXY: '', HTTPS_PROXY: '' }) });
  const DIR = EXE ? await app.evaluate(({ app }) => app.getAppPath()) : WIN;
  await app.evaluate(({ Notification }, [dir, C]) => {
    const q = m => process.mainModule.require(m); Object.assign(q(dir + '/core.js').C, C);
    { const si = q(dir + '/sites.js').S, fs = q('fs'), l = n => fs.readFileSync(dir + '/app/' + n, 'utf8'); si.code = '(function(){' + l('finder.js').replace('local:false', 'local:true') + '\n' + l('anbieter.js') + '})();'; } // Adressen der Testwelt sind lokal
    global.NOTES = []; Notification.prototype.show = function () { global.NOTES.push(this.title + ' | ' + this.body); }; Notification.isSupported = () => true;
    const f = global.fetch; global.fetch = (u, o) => (/raw\.githubusercontent\.com/.test(String(u)) ? f('http://localhost:8200/liste', o) : f(u, o));
  }, [DIR, W.dienste()]);
  const w = await app.firstWindow(); w.on('pageerror', e => errs.push(String(e))); w.on('console', m => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) errs.push(m.text()); });
  await w.waitForTimeout(1500);
  const ev = s => w.evaluate(s), until = async (s, ms = 30000) => { const e = Date.now() + ms; while (!(await ev(s))) { if (Date.now() > e) return false; await sleep(80); } return true; };
  return { app, w, ev, until, DIR, notes: () => app.evaluate(() => global.NOTES.splice(0)), toast: () => ev("document.querySelector('#toast').textContent") };
}
module.exports = { launch, T, sleep, px, errs, SHOTS, TMP, UD, ende: () => { console.log(bad ? '\n' + bad + ' FEHLER' : '\nalles ok'); process.exit(bad ? 1 : 0); } };
