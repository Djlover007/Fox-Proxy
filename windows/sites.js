'use strict';
// Seiten von Anbietern: Fenster zum Anmelden mit eigener, bleibender Sitzung, spaeter unsichtbar neu laden.
// Gelesen wird mit finder.js + anbieter.js, die in der Seite laufen. Das Passwort sieht nur die Seite selbst.
const { app, BrowserWindow, session, ipcMain } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const S = { code: '', wait: 30000, still: 2500, icon: '', proxyOn: () => false };
const code = () => { const f = n => fs.readFileSync(path.join(__dirname, 'app', n), 'utf8'); return S.code || (S.code = '(function(){' + f('finder.js') + '\n' + f('anbieter.js') + '})();'); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const okId = id => { id = String(id || ''); if (!/^[a-z0-9]{1,24}$/.test(id)) throw new Error('Unbekannter Anbieter'); return id; };
const okUrl = u => { let x = null; try { x = new URL(String(u || '')); } catch (e) {} if (!x || !/^https?:$/.test(x.protocol)) throw new Error('Das ist keine Internet-Adresse'); return x.href; };
const PART = id => 'persist:anb-' + id;
const known = new Set(), open = new Map(); // offene Fenster je Anbieter

ipcMain.on('anb:code', e => { e.returnValue = known.has(e.sender.session) ? code() : ''; });

async function ses(id) {
  const s = session.fromPartition(PART(id));
  await s.setProxy({ mode: S.proxyOn() ? 'direct' : 'system' }); // nie ueber die eigene PC-Adresse: dort wechselt die IP
  if (known.has(s)) return s;
  known.add(s);
  s.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'anbieter-preload.js') });
  s.setPermissionRequestHandler((wc, p, cb) => cb(p === 'clipboard-sanitized-write'));
  s.on('will-download', (e, item, wc) => {
    const big = item.getTotalBytes() > 5e6, name = item.getFilename(), typ = item.getMimeType();
    if (big || !(/^text\/(plain|csv)|json|octet-stream/i.test(typ) || /\.(txt|csv|json|list)$/i.test(name)) || /\.(xlsx?|zip|pdf|exe|msi)$/i.test(name)) return; // normal speichern lassen
    const f = path.join(os.tmpdir(), 'fox-' + Date.now().toString(36) + Math.random().toString(36).slice(2) + '.tmp');
    item.setSavePath(f);
    item.once('done', (e2, state) => {
      let t = ''; try { if (state === 'completed') t = fs.readFileSync(f, 'utf8'); } catch (x) {}
      try { fs.unlinkSync(f); } catch (x) {}
      if (t && t.indexOf('\0') < 0 && wc && !wc.isDestroyed()) wc.mainFrame.executeJavaScript('window.__foxAnb&&__foxAnb.text(' + JSON.stringify(t) + ')').catch(() => {});
    });
  });
  return s;
}
/** Ohne „angemeldet bleiben“ waere die Anmeldung nach dem Beenden weg: Sitzungs-Cookies 30 Tage behalten */
async function keepLogin(id) {
  try {
    const s = session.fromPartition(PART(id)), exp = Math.round(Date.now() / 1000) + 30 * 86400;
    for (const c of await s.cookies.get({ session: true })) {
      const o = { url: (c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: exp };
      if (!c.hostOnly) o.domain = c.domain;
      await s.cookies.set(o).catch(() => {});
    }
    await s.cookies.flushStore();
  } catch (e) {}
}
/** Stand der Seite; null, solange sie noch laedt */
async function ask(wc, rev) {
  if (!wc || wc.isDestroyed()) return null;
  const r = await Promise.race([wc.mainFrame.executeJavaScript('window.__foxAnb?__foxAnb(' + rev + '):0').catch(() => null), sleep(4000).then(() => null)]);
  if (r === 0 && /^https?:/.test(wc.getURL())) wc.mainFrame.executeJavaScript(code()).catch(() => {});
  try { return typeof r === 'string' ? JSON.parse(r) : null; } catch (e) { return null; }
}
const add = (found, o) => { if (o && Array.isArray(o.items)) for (const i of o.items) found.set(String(i.k), i); };

async function siteOpen(a) {
  const id = okId(a.id), url = okUrl(a.url), da = open.get(id);
  if (da) { da.focus(); throw new Error('Die Seite ist schon offen'); }
  await ses(id);
  return new Promise(ok => {
    const bw = new BrowserWindow({ width: 1200, height: 880, title: 'Fox Proxy – Anbieter', icon: S.icon || undefined, autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'fenster-preload.js') } });
    const found = new Map(); let guest = null, rev = -1, last = { url }, busy = false, done = false;
    open.set(id, bw); bw.removeMenu();
    const fin = items => { if (done) return; done = true; clearInterval(t); open.delete(id); keepLogin(id).then(() => ok({ items, url: last.url })); };
    bw.webContents.on('did-attach-webview', (e, wc) => { guest = wc; });
    const t = setInterval(async () => {
      if (busy || !guest) return; busy = true;
      const o = await ask(guest, rev); busy = false;
      if (!o || done || bw.isDestroyed()) return;
      rev = o.rev; last = o; add(found, o);
      bw.webContents.send('anb:stand', { n: found.size, mask: [...found.values()].filter(x => x.mask).length, login: o.login, url: o.url });
    }, 600);
    bw.webContents.ipc.on('anb:take', () => { if ([...found.values()].some(x => !x.mask)) { fin([...found.values()]); bw.destroy(); } });
    bw.on('closed', () => fin([]));
    bw.loadFile(path.join(__dirname, 'browser.html'), { search: new URLSearchParams({ part: PART(id), url, anb: String(a.name || 'Anbieter').slice(0, 40) }).toString() });
  });
}
async function siteLoad(a) {
  const id = okId(a.id), urls = (Array.isArray(a.urls) ? a.urls : []).slice(0, 6).map(okUrl);
  if (open.has(id)) throw new Error('Die Seite ist gerade offen');
  await ses(id);
  const bw = new BrowserWindow({ show: false, width: 1280, height: 1000, webPreferences: { partition: PART(id), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, disableDialogs: true } }), wc = bw.webContents, found = new Map();
  let login = false, gone = false, err = '', at = ''; open.set(id, bw); bw.on('closed', () => { gone = true; });
  wc.setAudioMuted(true); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    for (const u of urls) {
      let rev = -1, n = 0, t0 = Date.now(), ruhe = t0, bad = '';
      await wc.loadURL('about:blank').catch(() => {}); // sonst zaehlt die vorige Seite mit, bis die neue da ist
      wc.loadURL(u).catch(e => { if (e.errno !== -3 && e.code !== 'ERR_ABORTED') bad = 'Seite nicht erreichbar'; });
      while (!gone && !bad && Date.now() - t0 < S.wait) {
        await sleep(500);
        const o = await ask(wc, rev); if (!o) continue;
        rev = o.rev; at = o.url; add(found, o);
        if (o.n !== n) { n = o.n; ruhe = Date.now(); }
        if (n && Date.now() - ruhe > S.still && o.ready) break;
        if (!n && o.login && o.ready && Date.now() - t0 > 5000) { login = true; break; }
      }
      if (bad && !err) err = bad;
      if (login) break;
    }
  } finally { open.delete(id); if (!gone) bw.destroy(); }
  await keepLogin(id);
  if (!found.size && err) throw new Error(err);
  return { items: [...found.values()], login, url: at };
}
async function siteForget(a) {
  const id = okId(a.id), bw = open.get(id); if (bw && !bw.isDestroyed()) bw.destroy();
  const s = session.fromPartition(PART(id)); await s.clearStorageData(); await s.clearCache(); await s.cookies.flushStore();
  return {};
}
/** Beim Start: Reste entfernter Anbieter von der Platte loeschen */
function siteKeep(a) {
  const dir = path.join(app.getPath('userData'), 'Partitions'), ids = new Set((a.ids || []).map(x => 'anb-' + x)); let l = [];
  try { l = fs.readdirSync(dir); } catch (e) {}
  for (const n of l) if (/^anb-/.test(n) && !ids.has(n) && !open.has(n.slice(4))) try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch (e) {}
  return {};
}
module.exports = { S, siteOpen, siteLoad, siteForget, siteKeep };
