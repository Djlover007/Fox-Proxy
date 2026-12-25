'use strict';
// Fox Proxy fuer Windows: gleiche Oberflaeche wie auf Android, Technik in Node.
const { app, BrowserWindow, ipcMain, clipboard, dialog, shell, session, Notification, Tray, Menu, nativeImage, safeStorage, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const core = require('./core');
const LocalProxy = require('./localproxy');
const Runner = require('./runner');
const watcher = require('./watcher');
const sysproxy = require('./sysproxy');
const sites = require('./sites');
const SMOKE = process.env.FOX_SMOKE || '';
const SYSF = () => path.join(app.getPath('userData'), 'sysproxy.json');

// Windows startet uns nach Stromausfall oder Absturz einmal nur zum Aufraeumen
if (process.argv.includes('--restore-proxy')) {
  try { sysproxy.restoreStale(SYSF()); } catch (e) {}
  setTimeout(() => app.exit(0), 3000);
  return;
}
// Der Proxy-Browser darf die echte IP nicht ueber WebRTC (UDP am Proxy vorbei) verraten
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');

app.setAppUserModelId('de.foxproxy.app');
const BUILD = Number(String(app.getVersion()).split('.')[1]) || 0;
const ICON = path.join(__dirname, 'icon.png');
let win = null, tray = null, quitting = false, hidden = false, sharedText = '', bwCount = 0;
const proxyAuth = new Map(); // Sitzung -> {user, pass, host} fuer den Proxy-Browser

if (!app.requestSingleInstanceLock()) { app.quit(); }

function fileFromArgs(argv) {
  const f = argv.slice(1).find(a => /\.(txt|csv|list)$/i.test(a) && fs.existsSync(a));
  if (!f) return '';
  try { return fs.readFileSync(f, 'utf8').slice(0, 8 * 1048576); } catch (e) { return ''; }
}

app.on('second-instance', (e, argv) => {
  const t = fileFromArgs(argv);
  if (t && win) win.webContents.send('ev:shared', { text: t });
  showWin();
});

function showWin() {
  if (!win) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 860, minWidth: 380, minHeight: 560,
    title: 'Fox Proxy', icon: ICON, backgroundColor: '#f7f5f2', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('show', () => { hidden = false; updateTray(); });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } else e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', e => {
    if (!quitting && (bgOn() || testing())) {
      e.preventDefault(); win.hide(); hidden = true; updateTray();
      if (!watch.cfg.hintShown || testing()) {
        if (!testing()) { watch.cfg.hintShown = true; saveWatch(); }
        notify(testing() ? 'Der Test läuft weiter' : 'Fox Proxy läuft weiter', (testing() ? 'Du bekommst eine Mitteilung, wenn er fertig ist.' : lp.srv ? 'Deine PC-Adresse bleibt aktiv.' : 'Der Wächter prüft deine gemerkten Proxys im Hintergrund.') + ' Rechtsklick auf den Fuchs unten rechts zum Beenden.');
      }
    }
  });
  win.on('session-end', () => sysOff()); // Windows faehrt herunter
  win.on('closed', () => { win = null; });
}

// ---------- Hilfen ----------
function ok(fn) {
  return async (e, a) => {
    try { return await fn(a || {}, e); } catch (err) { return { __err: String((err && err.message) || err) }; }
  };
}
function send(ch, d) { if (win && !win.isDestroyed()) win.webContents.send(ch, d); }
function notify(title, body) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon: ICON });
    n.on('click', showWin);
    n.show();
  } catch (e) {}
}
async function getText(url, ms, max) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms), h = { 'User-Agent': core.C.UA };
  try {
    const u = new URL(url);
    if (u.username) { h.Authorization = 'Basic ' + Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64'); u.username = u.password = ''; }
    const r = await fetch(u, { signal: ctl.signal, headers: h, redirect: 'follow' });
    if (!r.ok) throw new Error('Seite antwortet mit ' + r.status);
    const t2 = await r.text();
    return t2.slice(0, max);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Zeitüberschreitung');
    if (/fetch failed/i.test(String(e.message))) throw new Error('Keine Verbindung zur Seite');
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- Proxy-Plugin ----------
const runner = new Runner(d => send('ev:run', d), runInfo);
const testing = () => !!(runner.cur && runner.active(runner.cur));
let saver = null, doneId = '';
/** Taskleiste, PC wachhalten und Mitteilung, wenn der Test im Hintergrund fertig wird */
function runInfo(c) {
  const on = runner.active(c), n = c.items.length;
  if (on && saver === null) saver = powerSaveBlocker.start('prevent-app-suspension');
  if (!on && saver !== null) { powerSaveBlocker.stop(saver); saver = null; }
  if (win && !win.isDestroyed()) win.setProgressBar(on ? Math.max(0.02, c.goal ? Math.max(c.hits / c.goal.n, c.done / n) : c.done / n) : -1, { mode: c.paused ? 'paused' : 'normal' });
  if (on || doneId === c.id) return;
  doneId = c.id;
  if (c.state !== 'stop' && n > 5 && !(win && !win.isDestroyed() && win.isVisible() && win.isFocused())) {
    notify(c.state === 'offline' ? 'Test abgebrochen: kein Internet' : c.goal ? (c.hits ? c.hits + ' gute Proxys gefunden' : 'Keine guten Proxys gefunden') : 'Test fertig',
      (c.ok === 1 ? '1 Proxy geht' : c.ok + ' Proxys gehen') + ', ' + c.done + ' von ' + n + ' getestet.');
  }
}
ipcMain.handle('proxy:runStart', ok(a => runner.start(a)));
ipcMain.handle('proxy:runStop', ok(() => { runner.stop(); return {}; }));
ipcMain.handle('proxy:runState', ok(a => runner.status(a.since)));
ipcMain.handle('proxy:runAck', ok(a => { if (runner.cur && !testing() && runner.cur.id === a.id) runner.cur = null; return {}; }));
ipcMain.handle('proxy:speed', ok(a => core.speed(new core.Ctx(), core.px(a), Number(a.bytes) || 1000000, !!a.plain)));
ipcMain.handle('proxy:myIp', ok(async () => { const c = new core.Ctx(), e = await core.environment(c); c.stop(); return { ip: e.ip, online: e.online }; }));
ipcMain.handle('proxy:fetchText', ok(async a => ({ text: await getText(String(a.url || ''), 20000, 8 * 1048576) })));
/** Schnittstelle eines Anbieters: folgt keiner Weiterleitung, damit der Schluessel nur dort ankommt, wo er hingehoert */
ipcMain.handle('proxy:api', ok(async a => {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 40000);
  try {
    const r = await fetch(String(a.url || ''), { method: a.method === 'POST' ? 'POST' : 'GET', headers: Object.assign({ 'User-Agent': 'FoxProxy (Windows)' }, a.headers), body: a.body || undefined, redirect: 'manual', signal: ctl.signal });
    return { status: r.status, text: (await r.text()).slice(0, 8 * 1048576) };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Zeitüberschreitung');
    if (/fetch failed/i.test(String(e.message))) throw new Error('Keine Verbindung zur Seite');
    throw e;
  } finally { clearTimeout(t); }
}));
ipcMain.handle('proxy:clip', ok(async () => ({ text: String((await clipboard.readText()) || '') })));
ipcMain.handle('proxy:copy', ok(async a => { await clipboard.writeText(String(a.text || '')); return {}; }));
ipcMain.handle('proxy:shareText', ok(async a => { await clipboard.writeText(String(a.text || '')); return { copied: true }; }));
ipcMain.handle('proxy:openUrl', ok(a => { shell.openExternal(String(a.url || '')); return {}; }));
ipcMain.handle('proxy:getShared', ok(() => { const t = sharedText; sharedText = ''; return { text: t }; }));
ipcMain.handle('proxy:notifyPerm', ok(() => ({ granted: Notification.isSupported() })));
ipcMain.handle('proxy:saveText', ok(async a => {
  const name = String(a.name || 'proxys.txt');
  const dir = path.join(app.getPath('downloads'), 'Fox Proxy');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  const r = await dialog.showSaveDialog(win, {
    title: 'Proxys speichern', defaultPath: path.join(dir, name),
    filters: [{ name: name.endsWith('.json') ? 'JSON' : 'Textdatei', extensions: [name.endsWith('.json') ? 'json' : 'txt'] }]
  });
  if (r.canceled || !r.filePath) throw new Error('Abgebrochen');
  fs.writeFileSync(r.filePath, String(a.text || ''), 'utf8');
  return { path: r.filePath };
}));

// ---------- Browser ueber Proxy ----------
ipcMain.handle('proxy:openBrowser', ok(async a => {
  const p = core.px(a);
  const scheme = p.type.startsWith('socks5') ? 'socks5' : p.type.startsWith('socks4') ? 'socks4' : 'http';
  const host = p.host.includes(':') ? '[' + p.host + ']' : p.host;
  // SOCKS mit Anmeldung kann Chromium nicht selbst: ueber die eigene Zwischenstation
  let relay = null, rule = scheme + '://' + host + ':' + p.port;
  if (p.user && scheme !== 'http') { relay = new LocalProxy(); rule = 'http://127.0.0.1:' + await relay.start({ pool: [p], port: 0 }); }
  const part = 'proxy-' + (++bwCount);
  const ses = session.fromPartition(part);
  await ses.setProxy({ proxyRules: rule, proxyBypassRules: '<local>' });
  if (p.user) proxyAuth.set(ses, { user: p.user, pass: p.pass, at: p.host + ':' + p.port, tries: 0, t: 0 });
  const bw = new BrowserWindow({
    width: 1200, height: 820, title: 'Fox Proxy – Browser', icon: ICON, autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false }
  });
  bw.removeMenu();
  const q = new URLSearchParams({
    part, url: String(a.url || 'https://www.google.com/'),
    via: scheme.toUpperCase() + ' ' + p.host + ':' + p.port + (p.user ? ' · mit Anmeldung' : '')
  });
  bw.loadFile(path.join(__dirname, 'browser.html'), { search: q.toString() });
  bw.on('closed', () => { if (relay) relay.stop(); proxyAuth.delete(ses); ses.clearStorageData().catch(() => {}); });
  return {};
}));
// Seiten von Anbietern: anmelden, Proxys uebernehmen, spaeter neu laden
sites.S.icon = ICON; sites.S.proxyOn = () => sysOn;
for (const m of ['siteOpen', 'siteLoad', 'siteForget', 'siteKeep']) ipcMain.handle('proxy:' + m, ok(a => sites[m](a)));
app.on('web-contents-created', (e, wc) => {
  if (wc.getType() === 'webview') wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.setWindowOpenHandler(({ url }) => {
    if (wc.getType() === 'webview') { wc.loadURL(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
});
app.on('login', (e, wc, details, authInfo, cb) => {
  if (!authInfo.isProxy) return;
  const at = authInfo.host + ':' + authInfo.port, c = (wc && proxyAuth.get(wc.session)) || [...proxyAuth.values()].find(x => x.at === at);
  if (!c) return;
  if (Date.now() - c.t > 15000) c.tries = 0;
  c.t = Date.now();
  if (c.tries++ < 5) { e.preventDefault(); cb(c.user, c.pass); }
});

// ---------- Waechter (solange Fox Proxy laeuft, auch im Infobereich) ----------
const WFILE = () => path.join(app.getPath('userData'), 'watch.json');
const watch = { cfg: { on: false, hours: 3, list: [], timeout: 10000, notify: true }, res: {}, last: 0, running: false };
function loadWatch() {
  try { const t = fs.readFileSync(WFILE()); Object.assign(watch, JSON.parse(t[0] === 123 ? t.toString('utf8') : dec(t))); } catch (e) {}
}
function saveWatch() { try { writeSafe(WFILE(), enc(JSON.stringify({ cfg: watch.cfg, res: watch.res, last: watch.last, told: watch.told }))); } catch (e) {} }

// ---------- Sicherer Speicher (Windows-DPAPI ueber safeStorage) ----------
function enc(t) { if (!safeStorage.isEncryptionAvailable()) throw new Error('Sicherer Speicher nicht verfügbar'); return safeStorage.encryptString(t); }
function dec(b) { return safeStorage.decryptString(b); }
function writeSafe(f, data) { fs.writeFileSync(f + '.tmp', data); fs.renameSync(f + '.tmp', f); }
const SFILE = k => path.join(app.getPath('userData'), 'sec_' + String(k).replace(/[^a-z0-9-]/gi, '') + '.bin');
ipcMain.handle('proxy:secSet', ok(a => { writeSafe(SFILE(a.key), enc(String(a.value || ''))); return {}; }));
ipcMain.handle('proxy:secGet', ok(a => {
  const f = SFILE(a.key);
  if (!fs.existsSync(f)) return { has: false, value: '' };
  try { return { has: true, value: dec(fs.readFileSync(f)) }; }
  catch (e) { try { fs.renameSync(f, f + '.bad'); } catch (x) {} return { has: false, value: '', lost: true }; }
}));

// ---------- PC-Adresse und Windows-Proxy ----------
const lp = new LocalProxy();
let sysOn = false;
function bgOn() { return watch.cfg.on || !!lp.srv; }
function sysOff() {
  if (process.platform !== 'win32') { sysOn = false; return; }
  try { sysproxy.restore(SYSF()); sysOn = false; } catch (e) {}
}
ipcMain.handle('proxy:localStart', ok(async a => {
  sysOff();
  await lp.start(a);
  if (a.system) {
    if (process.platform !== 'win32') { await lp.stop(); throw new Error('Das geht nur unter Windows'); }
    try {
      sysproxy.set(lp.status().port, SYSF(), app.isPackaged ? process.execPath : ''); sysOn = true;
      // Aufpasser: raeumt auf, falls Fox Proxy abstuerzt oder hart beendet wird
      spawn(process.execPath, [path.join(__dirname, 'watchdog.js'), 'start', String(process.pid), SYSF()], { detached: true, stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) }).unref();
    } catch (e) { sysOff(); await lp.stop(); updateTray(); throw new Error('Windows-Proxy ließ sich nicht setzen'); }
  }
  updateTray();
  return Object.assign(lp.status(), { system: sysOn });
}));
ipcMain.handle('proxy:localStop', ok(async () => { sysOff(); await lp.stop(); updateTray(); return {}; }));
ipcMain.handle('proxy:localPool', ok(a => { if (lp.srv && Array.isArray(a.pool)) lp.setPool(a.pool); return {}; }));
ipcMain.handle('proxy:localStatus', ok(() => Object.assign(lp.status(), { system: sysOn })));

// ---------- Ablauf-Erinnerung ----------
function checkExpiry() {
  const list = watch.cfg.exp || [], told = watch.told || (watch.told = {}), today = new Date(); today.setHours(0, 0, 0, 0);
  let ch = false;
  for (const x of list) {
    const d = Math.round((new Date(x.exp + 'T00:00:00') - today) / 864e5);
    const step = d < 0 ? 'over' : d <= 1 ? 'd1' : d <= 3 ? 'd3' : d <= 7 ? 'd7' : '';
    const k = x.key + '|' + x.exp;
    if (!step || told[k] === step) continue;
    told[k] = step; ch = true;
    notify(d < 0 ? (x.many ? 'Proxys' : 'Proxy') + ' abgelaufen' : (x.many ? 'Proxys laufen ' : 'Proxy läuft ') + (d === 0 ? 'heute ab' : d === 1 ? 'morgen ab' : 'in ' + d + ' Tagen ab'), x.name + (x.note ? ' · ' + x.note : ''));
  }
  if (ch) saveWatch();
}

async function runWatch(byHand) {
  const list = watch.cfg.list || [];
  if (watch.running || !list.length) return;
  watch.running = true;
  const ctx = new core.Ctx();
  try {
    const r = await watcher.check(ctx, list, { timeout: watch.cfg.timeout, prev: watch.res, abos: watch.cfg.abos, getText: u => getText(u, 20000, 8 * 1048576) });
    for (const k of Object.keys(r.res)) {
      const x = r.res[k], old = watch.res[k];
      x.hist = ((old && old.hist) || []).concat([{ t: x.t, ok: !!x.ok, ms: x.ms || 0 }]).slice(-30);
      watch.res[k] = x;
    }
    const keys = new Set(list.map(x => x.key));
    for (const k of Object.keys(watch.res)) if (!keys.has(k)) delete watch.res[k];
    if (!r.offline) watch.last = Date.now(); // ohne Internet: beim naechsten Takt nochmal
    saveWatch();
    send('ev:watchDone', { offline: !!r.offline });
    if (byHand === 'tray') notify(r.offline ? 'Kein Internet' : 'Gemerkte geprüft', r.offline ? 'Die Prüfung läuft später nochmal.' : Object.values(r.res).filter(x => x.ok).length + ' von ' + list.length + ' gehen.');
    if (watch.cfg.notify && (r.down.length || r.up.length)) {
      const j = l => l.slice(0, 4).join(', ') + (l.length > 4 ? ' und ' + (l.length - 4) + ' weitere' : '');
      if (r.down.length) notify(r.down.length === 1 ? 'Ein gemerkter Proxy geht nicht mehr' : r.down.length + ' gemerkte Proxys gehen nicht mehr', j(r.down) + (r.up.length ? ' · Wieder da: ' + j(r.up) : ''));
      else notify(r.up.length === 1 ? 'Ein Proxy geht wieder' : r.up.length + ' Proxys gehen wieder', j(r.up));
    }
  } finally { ctx.stop(); watch.running = false; }
}
setInterval(() => {
  checkExpiry();
  if (watch.cfg.on && Date.now() - (watch.last || 0) >= watch.cfg.hours * 3600e3) runWatch();
}, 5 * 60e3);

function updateTray() {
  const need = bgOn() || hidden; // versteckt ohne Fuchs-Symbol waere Fox Proxy nicht mehr zu finden
  if (need && !tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('Fox Proxy läuft im Hintergrund');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Fox Proxy öffnen', click: showWin },
      { label: 'Gemerkte jetzt prüfen', click: () => runWatch('tray') },
      { type: 'separator' },
      { label: 'Beenden', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', showWin);
  } else if (!need && tray) { tray.destroy(); tray = null; }
}

ipcMain.handle('proxy:setWatch', ok(a => {
  const wasOn = watch.cfg.on;
  watch.cfg = Object.assign(watch.cfg, { on: !!a.on, hours: Math.max(1, Number(a.hours) || 3), list: a.list || [], timeout: Number(a.timeout) || 10000, notify: a.notify !== false, exp: a.exp || [], abos: a.abos || [] });
  if (a.restart && a.on && !wasOn) watch.last = Date.now();
  saveWatch(); updateTray(); checkExpiry();
  try { if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: watch.cfg.on, args: ['--hidden'] }); } catch (e) {}
  return {};
}));
ipcMain.handle('proxy:watchNow', ok(() => { runWatch(); return {}; }));
ipcMain.handle('proxy:getWatch', ok(() => ({ res: watch.res, last: watch.last })));

// ---------- App-Update ueber GitHub ----------
let updFile = '';
ipcMain.handle('upd:info', ok(() => ({ versionCode: BUILD, versionName: app.getVersion() })));
ipcMain.handle('upd:download', ok(async a => {
  const r = await fetch(String(a.url), { redirect: 'follow' });
  if (!r.ok) throw new Error('Download ging nicht (' + r.status + ')');
  const total = Number(r.headers.get('content-length')) || 0;
  updFile = path.join(os.tmpdir(), 'FoxProxy-Setup-' + Date.now() + '.exe');
  const out = fs.createWriteStream(updFile);
  let got = 0, lastP = -1;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
    const pc = total ? Math.floor(got / total * 100) : 0;
    if (pc !== lastP) { lastP = pc; send('ev:updater:progress', { percent: pc }); }
  }
  await new Promise(res => out.end(res));
  return { path: updFile };
}));
ipcMain.handle('upd:install', ok(() => {
  if (!updFile || !fs.existsSync(updFile)) throw new Error('Update nicht geladen');
  spawn(updFile, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => { quitting = true; app.quit(); }, 400);
  return {};
}));

// ---------- Start ----------
app.whenReady().then(() => {
  if (process.platform === 'win32') sysOff(); // Rest nach Absturz aufraeumen
  loadWatch();
  sharedText = fileFromArgs(process.argv);
  createWindow();
  updateTray();
});
app.on('before-quit', () => { quitting = true; runner.stop(); sysOff(); });
if (SMOKE) require('./smoke')({ app, get win() { return win; }, out: SMOKE });
app.on('window-all-closed', () => { if (!bgOn()) app.quit(); });
app.on('activate', showWin);
