'use strict';
// Fox Proxy fuer Windows: gleiche Oberflaeche wie auf Android, Technik in Node.
const { app, BrowserWindow, ipcMain, clipboard, dialog, shell, session, Notification, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const core = require('./core');

app.setAppUserModelId('de.foxproxy.app');
const BUILD = Number(String(app.getVersion()).split('.')[1]) || 0;
const ICON = path.join(__dirname, 'icon.png');
let win = null, tray = null, quitting = false, sharedText = '', bwCount = 0;
const proxyAuth = new Map(); // "host:port" -> {user, pass} fuer den Proxy-Browser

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
    width: 500, height: 900, minWidth: 380, minHeight: 560,
    title: 'Fox Proxy', icon: ICON, backgroundColor: '#f7f5f2', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } else e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', e => {
    if (!quitting && watch.cfg.on) {
      e.preventDefault(); win.hide();
      if (!watch.cfg.hintShown) {
        watch.cfg.hintShown = true; saveWatch();
        notify('Fox Proxy läuft weiter', 'Der Wächter prüft deine gemerkten Proxys im Hintergrund. Rechtsklick auf den Fuchs unten rechts zum Beenden.');
      }
    }
  });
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
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': core.C.UA }, redirect: 'follow' });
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
ipcMain.handle('proxy:test', ok(a => core.runTest(a, core.C.gen)));
ipcMain.handle('proxy:speed', ok(a => core.speed(core.px(a), Math.max(15000, Number(a.timeout) || 15000), Number(a.bytes) || 1000000)));
ipcMain.handle('proxy:stop', ok(() => { core.stopAll(); return {}; }));
ipcMain.handle('proxy:myIp', ok(async () => ({ ip: JSON.parse(await getText('https://api.ipify.org/?format=json', 10000, 4096)).ip || '' })));
ipcMain.handle('proxy:fetchText', ok(async a => ({ text: await getText(String(a.url || ''), 20000, 8 * 1048576) })));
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
  const part = 'proxy-' + (++bwCount);
  const ses = session.fromPartition(part);
  await ses.setProxy({ proxyRules: scheme + '://' + host + ':' + p.port, proxyBypassRules: '<local>' });
  if (p.user) proxyAuth.set(p.host + ':' + p.port, { user: p.user, pass: p.pass, tries: 0 });
  const bw = new BrowserWindow({
    width: 1200, height: 820, title: 'Fox Proxy – Browser', icon: ICON, autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false }
  });
  bw.removeMenu();
  const q = new URLSearchParams({
    part, url: String(a.url || 'https://www.google.com/'),
    via: scheme.toUpperCase() + ' ' + p.host + ':' + p.port + (p.user ? (scheme === 'http' ? ' · mit Anmeldung' : ' · Anmeldung bei SOCKS kann der Browser nicht') : '')
  });
  bw.loadFile(path.join(__dirname, 'browser.html'), { search: q.toString() });
  bw.on('closed', () => { proxyAuth.delete(p.host + ':' + p.port); ses.clearStorageData().catch(() => {}); });
  return {};
}));
app.on('web-contents-created', (e, wc) => {
  wc.setWindowOpenHandler(({ url }) => {
    if (wc.getType() === 'webview') { wc.loadURL(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
});
app.on('login', (e, wc, details, authInfo, cb) => {
  if (!authInfo.isProxy) return;
  const c = proxyAuth.get(authInfo.host + ':' + authInfo.port);
  if (c && c.tries++ < 3) { e.preventDefault(); cb(c.user, c.pass); }
});

// ---------- Waechter (solange Fox Proxy laeuft, auch im Infobereich) ----------
const WFILE = () => path.join(app.getPath('userData'), 'watch.json');
const watch = { cfg: { on: false, hours: 3, list: [], timeout: 10000, notify: true }, res: {}, last: 0, running: false };
function loadWatch() { try { Object.assign(watch, JSON.parse(fs.readFileSync(WFILE(), 'utf8'))); } catch (e) {} }
function saveWatch() { try { fs.writeFileSync(WFILE(), JSON.stringify({ cfg: watch.cfg, res: watch.res, last: watch.last })); } catch (e) {} }

async function runWatch() {
  const list = watch.cfg.list || [];
  if (watch.running || !list.length) return;
  watch.running = true;
  try {
    const now = Date.now(), down = [], up = [];
    let i = 0;
    const out = new Array(list.length);
    async function worker() {
      while (i < list.length) {
        const k = i++, px = list[k];
        try { out[k] = await core.runTest(Object.assign({}, px, { timeout: watch.cfg.timeout, anon: false, https: false }), core.C.gen); }
        catch (e) { out[k] = { ok: false, error: core.fehler(e) }; }
      }
    }
    await Promise.all(Array.from({ length: Math.min(10, list.length) }, worker));
    list.forEach((px, k) => {
      const r = out[k] || { ok: false, error: 'Fehler' }, prev = watch.res[px.key];
      const wasOk = prev ? prev.ok !== false : px.lastOk !== false;
      const name = px.host + ':' + px.port;
      if (wasOk && !r.ok) down.push(name);
      if (!wasOk && r.ok) up.push(name);
      r.t = now;
      r.hist = ((prev && prev.hist) || []).concat([{ t: now, ok: !!r.ok, ms: r.ms || 0 }]).slice(-30);
      watch.res[px.key] = r;
    });
    watch.last = now; saveWatch();
    send('ev:watchDone', {});
    if (watch.cfg.notify && (down.length || up.length)) {
      const j = l => l.slice(0, 4).join(', ') + (l.length > 4 ? ' und ' + (l.length - 4) + ' weitere' : '');
      if (down.length) notify(down.length === 1 ? 'Ein gemerkter Proxy geht nicht mehr' : down.length + ' gemerkte Proxys gehen nicht mehr', j(down) + (up.length ? ' · Wieder da: ' + j(up) : ''));
      else notify(up.length === 1 ? 'Ein Proxy geht wieder' : up.length + ' Proxys gehen wieder', j(up));
    }
  } finally { watch.running = false; }
}
setInterval(() => {
  if (watch.cfg.on && Date.now() - (watch.last || 0) >= watch.cfg.hours * 3600e3) runWatch();
}, 5 * 60e3);

function updateTray() {
  if (watch.cfg.on && !tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('Fox Proxy – Wächter an');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Fox Proxy öffnen', click: showWin },
      { label: 'Gemerkte jetzt prüfen', click: () => runWatch() },
      { type: 'separator' },
      { label: 'Beenden', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', showWin);
  } else if (!watch.cfg.on && tray) { tray.destroy(); tray = null; }
}

ipcMain.handle('proxy:setWatch', ok(a => {
  const wasOn = watch.cfg.on;
  watch.cfg = Object.assign(watch.cfg, { on: !!a.on, hours: Math.max(1, Number(a.hours) || 3), list: a.list || [], timeout: Number(a.timeout) || 10000, notify: a.notify !== false });
  if (a.restart && a.on && !wasOn) watch.last = Date.now();
  saveWatch(); updateTray();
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
  loadWatch();
  sharedText = fileFromArgs(process.argv);
  createWindow();
  updateTray();
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (!watch.cfg.on) app.quit(); });
app.on('activate', showWin);
