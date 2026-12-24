'use strict';
// Proxy-Pruefung fuer Windows (Node). Gleiche Logik wie ProxyCore.java auf Android.
const net = require('net');
const tls = require('tls');
const dns = require('dns').promises;

const C = {
  UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FoxProxy',
  GEO: 'http://ip-api.com/json/?fields=status,message,country,countryCode,city,isp,query',
  GEO2: 'http://api.ipify.org/?format=json',
  ANON: 'http://httpbin.org/get',
  TLS_URL: 'https://api.ipify.org/?format=json',
  SPEED1: 'https://speed.cloudflare.com/__down?bytes=',
  SPEED2: 'http://speedtest.tele2.net/1MB.zip',
  HTML: 'http://example.com/',
  gen: 0
};
const open = new Set();

class PxErr extends Error {}

function px(a) {
  return {
    type: String(a.type || 'auto').toLowerCase(),
    host: String(a.host || ''),
    port: Number(a.port) || 0,
    user: String(a.user || ''),
    pass: String(a.pass || '')
  };
}

function stopAll() {
  C.gen++;
  for (const s of open) { try { s.destroy(); } catch (e) {} }
  open.clear();
}

// ---------- Socket mit gepuffertem Lesen ----------
class Conn {
  constructor(sock, to) {
    this.s = sock; this.to = to; this.buf = Buffer.alloc(0); this.ended = false; this.err = null; this.wait = null;
    open.add(sock);
    this.attach(sock);
  }
  attach(sock) {
    this.h = {
      data: d => { this.buf = Buffer.concat([this.buf, d]); this.kick(); },
      end: () => { this.ended = true; this.kick(); },
      close: () => { this.ended = true; this.kick(); },
      error: e => { this.err = e; this.kick(); },
      timeout: () => { const e = new Error('timeout'); e.code = 'ETIMEDOUT'; this.err = e; this.kick(); }
    };
    for (const k of Object.keys(this.h)) sock.on(k, this.h[k]);
    sock.setTimeout(this.to);
  }
  detach() { // vor dem TLS-Handshake: Rohdaten nicht mehr selbst lesen
    for (const k of Object.keys(this.h)) this.s.removeListener(k, this.h[k]);
    this.s.on('error', () => {});
    this.s.setTimeout(0);
    this.s.pause();
  }
  upgrade(tsock) { // nach TLS-Handshake auf die verschluesselte Verbindung wechseln
    this.raw = this.s; this.s = tsock; this.buf = Buffer.alloc(0); this.ended = false;
    open.add(tsock);
    this.attach(tsock);
  }
  kick() { if (this.wait) { const w = this.wait; this.wait = null; w(); } }
  more() { return new Promise(r => { this.wait = r; }); }
  async need(n) {
    while (this.buf.length < n) {
      if (this.err) throw this.err;
      if (this.ended) return false;
      await this.more();
    }
    return true;
  }
  async read(n) {
    if (!(await this.need(n))) throw new PxErr('Proxy hat die Verbindung geschlossen');
    const out = this.buf.subarray(0, n); this.buf = this.buf.subarray(n); return out;
  }
  async byte() { if (!(await this.need(1))) return -1; const b = this.buf[0]; this.buf = this.buf.subarray(1); return b; }
  async line() {
    for (;;) {
      const i = this.buf.indexOf(10);
      if (i >= 0) { const l = this.buf.subarray(0, i).toString('latin1').replace(/\r$/, ''); this.buf = this.buf.subarray(i + 1); return l; }
      if (this.buf.length > 8192) throw new PxErr('Zeile zu lang');
      if (this.err) throw this.err;
      if (this.ended) {
        if (!this.buf.length) throw new PxErr('Proxy hat die Verbindung geschlossen');
        const l = this.buf.toString('latin1'); this.buf = Buffer.alloc(0); return l;
      }
      await this.more();
    }
  }
  write(b) { this.s.write(b); }
  close() {
    for (const s of [this.s, this.raw]) if (s) { open.delete(s); try { s.destroy(); } catch (e) {} }
  }
}

function connect(host, port, to) {
  return new Promise((res, rej) => {
    const s = net.connect({ host, port });
    open.add(s);
    const t = setTimeout(() => { s.destroy(); const e = new Error('timeout'); e.code = 'ETIMEDOUT'; rej(e); }, to);
    s.once('connect', () => { clearTimeout(t); s.removeAllListeners('error'); res(s); });
    s.once('error', e => { clearTimeout(t); open.delete(s); rej(e); });
  });
}

function basic(p) { return Buffer.from(p.user + ':' + p.pass, 'utf8').toString('base64'); }
function code(status) { const n = parseInt(String(status).split(' ')[1], 10); return isNaN(n) ? 0 : n; }

async function tunnel(c, p, host, port) {
  if (p.type.startsWith('http')) {
    c.write('CONNECT ' + host + ':' + port + ' HTTP/1.1\r\nHost: ' + host + ':' + port + '\r\nUser-Agent: ' + C.UA + '\r\n' +
      (p.user ? 'Proxy-Authorization: Basic ' + basic(p) + '\r\n' : '') + '\r\n');
    const st = await c.line();
    if (!st.startsWith('HTTP/')) throw new PxErr('Kein HTTP-Proxy');
    while ((await c.line()) !== '') { /* Kopfzeilen */ }
    const k = code(st);
    if (k === 407) throw new PxErr('Proxy will Benutzername und Passwort (407)');
    if (k < 200 || k > 299) throw new PxErr('Tunnel abgelehnt (' + k + ')');
  } else if (p.type === 'socks5') {
    const auth = !!p.user;
    c.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
    const v = await c.byte(), m = await c.byte();
    if (v === -1) throw new PxErr(auth ? 'Proxy hat die Verbindung geschlossen' : 'Proxy hat die Verbindung geschlossen (vielleicht Anmeldung nötig)');
    if (v !== 5) throw new PxErr('Kein SOCKS5-Proxy');
    if (m === 0xFF && !auth) throw new PxErr('SOCKS5 will Benutzername und Passwort');
    if (m === 2) {
      if (!auth) throw new PxErr('SOCKS5 will Benutzername und Passwort');
      const u = Buffer.from(p.user, 'utf8'), pw = Buffer.from(p.pass, 'utf8');
      c.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([pw.length]), pw]));
      await c.byte();
      if ((await c.byte()) !== 0) throw new PxErr('SOCKS5: Anmeldung abgelehnt');
    } else if (m !== 0) throw new PxErr('SOCKS5: keine passende Anmeldeart');
    const h = Buffer.from(host, 'ascii');
    c.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
    if ((await c.byte()) !== 5) throw new PxErr('SOCKS5: falsche Antwort');
    const rep = await c.byte(); await c.byte();
    const at = await c.byte();
    const skip = at === 1 ? 4 : at === 4 ? 16 : at === 3 ? await c.byte() : 0;
    await c.read(skip + 2);
    if (rep !== 0) throw new PxErr('SOCKS5: Verbindung abgelehnt (Code ' + rep + ')');
  } else if (p.type.startsWith('socks4')) {
    const u = Buffer.from(p.user, 'utf8');
    let ip4 = null;
    try { const r = await dns.lookup(host, { family: 4 }); ip4 = r.address.split('.').map(Number); } catch (e) {}
    const head = Buffer.from([4, 1, port >> 8, port & 255]);
    if (ip4) c.write(Buffer.concat([head, Buffer.from(ip4), u, Buffer.from([0])]));
    else c.write(Buffer.concat([head, Buffer.from([0, 0, 0, 1]), u, Buffer.from([0]), Buffer.from(host, 'ascii'), Buffer.from([0])]));
    const v = await c.byte(), st = await c.byte();
    await c.read(6);
    if (v !== 0) throw new PxErr('Kein SOCKS4-Proxy');
    if (st !== 0x5A) throw new PxErr('SOCKS4: Verbindung abgelehnt (Code ' + st + ')');
  } else throw new PxErr('Unbekannter Typ ' + p.type);
}

// opt: maxBody, headOnly, countOnly
async function request(p, url, to, opt = {}) {
  const u = new URL(url);
  const isTls = u.protocol === 'https:';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = u.port ? Number(u.port) : (isTls ? 443 : 80);
  const pathq = (u.pathname || '/') + (u.search || '');
  const forward = !isTls && p.type.startsWith('http');
  const t0 = Date.now();
  const s = await connect(p.host, p.port, to);
  const c = new Conn(s, to);
  try {
    if (!forward) await tunnel(c, p, host, port);
    if (isTls) {
      const leftover = c.buf;
      c.detach();
      if (leftover.length) s.unshift(leftover);
      const ts = await new Promise((res, rej) => {
        const t = tls.connect({ socket: s, servername: net.isIP(host) ? undefined : host, ALPNProtocols: ['http/1.1'] });
        const tm = setTimeout(() => { t.destroy(); const e = new Error('timeout'); e.code = 'ETIMEDOUT'; rej(e); }, to);
        t.once('secureConnect', () => { clearTimeout(tm); res(t); });
        t.once('error', e => { clearTimeout(tm); e.tls = true; rej(e); });
      });
      c.upgrade(ts);
    }
    c.write('GET ' + (forward ? url : pathq) + ' HTTP/1.1\r\nHost: ' + host + (u.port ? ':' + u.port : '') + '\r\nUser-Agent: ' + C.UA +
      '\r\nAccept: */*\r\nAccept-Language: de-DE,de;q=0.9\r\nConnection: close\r\n' +
      (forward && p.user ? 'Proxy-Authorization: Basic ' + basic(p) + '\r\n' : '') + '\r\n');
    const r = await readResp(c, opt);
    r.ms = Date.now() - t0;
    return r;
  } finally { c.close(); }
}

async function readResp(c, { maxBody = 0, headOnly = false, countOnly = false }) {
  const st = await c.line();
  if (!st.startsWith('HTTP/')) throw new PxErr('Kein HTTP in der Antwort');
  const r = { code: code(st), headers: {}, body: '', bytes: 0, bodyMs: 0 };
  let l;
  while ((l = await c.line()) !== '') { const i = l.indexOf(':'); if (i > 0) r.headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
  if (headOnly) return r;
  const b0 = Date.now(), keep = countOnly ? 0 : maxBody, limit = countOnly ? 64 * 1048576 : maxBody;
  const parts = []; let kept = 0, n = 0;
  const take = buf => { n += buf.length; if (kept < keep) { const x = buf.subarray(0, keep - kept); parts.push(Buffer.from(x)); kept += x.length; } };
  const te = String(r.headers['transfer-encoding'] || '').toLowerCase(), cl = r.headers['content-length'];
  if (te.includes('chunked')) {
    while (n < limit) {
      const sz = parseInt((await c.line()).split(';')[0].trim() || '0', 16);
      if (!sz) break;
      take(await c.read(sz)); await c.line();
    }
  } else if (cl != null) {
    let left = Math.min(limit, parseInt(cl, 10) || 0);
    while (left > 0) {
      if (!(await c.need(1))) break;
      const k = Math.min(left, c.buf.length); take(c.buf.subarray(0, k)); c.buf = c.buf.subarray(k); left -= k;
    }
  } else {
    try {
      while (n < limit && (await c.need(1))) { const k = c.buf.length; take(c.buf); c.buf = c.buf.subarray(k); }
    } catch (e) { if (!n) throw e; }
  }
  r.bodyMs = Date.now() - b0; r.bytes = n; r.body = Buffer.concat(parts).toString('utf8');
  return r;
}

function fehler(e) {
  const c = e && e.code, m = String((e && e.message) || e);
  if (e instanceof PxErr) return m;
  if (c === 'ETIMEDOUT' || /timeout/i.test(m)) return 'Zeitüberschreitung';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'Adresse unbekannt';
  if (c === 'ECONNREFUSED') return 'Verbindung abgelehnt';
  if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return 'Nicht erreichbar';
  if (c === 'ECONNRESET' || c === 'EPIPE') return 'Verbindung vom Proxy getrennt';
  if (e && e.tls) return 'HTTPS-Fehler';
  return m.length > 80 ? m.slice(0, 80) : m;
}

function anonLevel(body, realIp) {
  try {
    const j = JSON.parse(body), origin = String(j.origin || ''), h = j.headers || {};
    const all = origin + ' ' + JSON.stringify(h);
    if (realIp && all.includes(realIp)) return 'transparent';
    if (origin.includes(',')) return 'anonym';
    for (const k of Object.keys(h)) {
      const x = k.toLowerCase();
      if (['via', 'forwarded', 'x-forwarded-for', 'x-real-ip', 'proxy-connection', 'client-ip'].includes(x) || x.startsWith('x-proxy')) return 'anonym';
    }
    return 'elite';
  } catch (e) { return ''; }
}

async function geoOnce(p, to) {
  const g = await request(p, C.GEO, to, { maxBody: 16384 });
  if (g.code === 200 && g.body.trim().startsWith('{')) return g;
  if (g.code === 407) throw new PxErr('Proxy will Benutzername und Passwort (407)');
  const g2 = await request(p, C.GEO2, to, { maxBody: 4096 });
  if (g2.code === 200 && g2.body.trim().startsWith('{')) return g2;
  if (g.code > 0) throw new PxErr('Proxy antwortet mit Fehler ' + g.code);
  return null;
}

async function checkSites(p, sites, to) {
  return Promise.all(sites.map(async s => {
    try {
      const r = await request(p, s.url, to, { headOnly: true });
      return { name: s.name, code: r.code, ms: r.ms, ok: r.code >= 200 && r.code < 400 };
    } catch (e) { return { name: s.name, code: 0, ok: false, error: fehler(e) }; }
  }));
}

async function speed(p, to, bytes) {
  let last = null;
  for (const u of [C.SPEED1 + bytes, C.SPEED2]) {
    try {
      const r = await request(p, u, to, { countOnly: true });
      if (r.code !== 200 || r.bytes < 50000) { last = new PxErr('Testdatei nicht bekommen (' + r.code + ')'); continue; }
      const ms = Math.max(1, r.bodyMs);
      return { ok: true, bytes: r.bytes, ms, kbs: Math.round(r.bytes / 1024 / (ms / 1000)) };
    } catch (e) { last = e; }
  }
  return { ok: false, error: last ? fehler(last) : 'Fehler' };
}

async function runTest(a, myGen) {
  const p = px(a);
  const to = Math.max(1000, Number(a.timeout) || 8000);
  const realIp = String(a.realIp || '');
  const rounds = Math.max(1, Math.min(10, Number(a.rounds) || 1));
  const r = { ok: false };

  const t0 = Date.now();
  try { const s = await connect(p.host, p.port, to); open.delete(s); s.destroy(); }
  catch (e) { r.stage = 'connect'; r.error = fehler(e); if (rounds > 1) r.rel = '0/' + rounds; return r; }
  r.connectMs = Date.now() - t0;
  if (myGen !== C.gen) { r.error = 'Abgebrochen'; return r; }

  const types = p.type === 'auto' ? ['http', 'socks5', 'socks4'] : [p.type];
  let geo = null, last = null;
  for (const ty of types) {
    if (myGen !== C.gen) break;
    p.type = ty;
    try {
      geo = await geoOnce(p, to);
      if (geo) { last = null; break; }
      last = new PxErr('Unbrauchbare Antwort');
    } catch (e) {
      last = e; geo = null;
      if (types.length > 1 && String(e.message).includes('407')) break;
    }
  }
  if (!geo) { r.stage = 'proxy'; r.error = last ? fehler(last) : 'Abgebrochen'; if (rounds > 1) r.rel = '0/' + rounds; return r; }
  r.ok = true; r.type = p.type;
  try {
    const j = JSON.parse(geo.body.trim());
    r.ip = j.query || j.ip || ''; r.country = j.country || ''; r.cc = j.countryCode || ''; r.city = j.city || ''; r.isp = j.isp || '';
    if (realIp && realIp === r.ip) r.anon = 'transparent';
  } catch (e) {}

  let sum = geo.ms, ok = 1;
  for (let i = 1; i < rounds && myGen === C.gen; i++) {
    try { const g = await geoOnce(p, to); if (g) { ok++; sum += g.ms; } } catch (e) {}
  }
  r.ms = Math.round(sum / ok);
  if (rounds > 1) { r.rel = ok + '/' + rounds; r.relOk = ok; r.relN = rounds; }

  if (a.anon !== false && myGen === C.gen && !r.anon) {
    if (p.type.startsWith('socks')) r.anon = 'elite';
    else { try { const an = await request(p, C.ANON, to, { maxBody: 262144 }); if (an.code === 200) r.anon = anonLevel(an.body, realIp); } catch (e) {} }
  }
  if (a.https !== false && myGen === C.gen) {
    try { const h = await request(p, C.TLS_URL, to, { maxBody: 4096 }); r.https = h.code === 200; if (r.https) r.cert = 'ok'; }
    catch (e) { r.https = false; if (certErr(e)) r.cert = 'bad'; }
  }
  if (a.tamper && myGen === C.gen) { const h = await htmlCheck(p, to); if (h) r.html = h; }
  if (Array.isArray(a.sites) && a.sites.length && myGen === C.gen) r.sites = await checkSites(p, a.sites, to);
  const target = String(a.target || '');
  if (target.startsWith('http') && myGen === C.gen) {
    try { const tr = await request(p, target, to, { headOnly: true }); r.target = { code: tr.code, ms: tr.ms }; }
    catch (e) { r.target = { code: 0, error: fehler(e) }; }
  }
  if (a.speed && myGen === C.gen) r.speed = await speed(p, Math.max(to, 15000), 1000000);
  return r;
}

// ---------- Manipulations-Check ----------
const CERT = /CERT|SELF_SIGNED|ISSUER|LEAF_SIGNATURE|ALTNAME/;
function certErr(e) { return !!(e && e.tls && CERT.test(String(e.code || ''))); }
const ACTIVE = /<(script|iframe|object|embed)\b/i;
// bekannte einfache Seite: muss gleich bleiben und darf nichts Aktives enthalten
function htmlState(body) {
  if (!/<h1>\s*Example Domain\s*<\/h1>/i.test(body)) return 'bad';
  return ACTIVE.test(body) ? 'bad' : 'ok';
}
async function htmlCheck(p, to) {
  try {
    const r = await request(p, C.HTML, to, { maxBody: 65536 });
    return r.code === 200 ? htmlState(r.body) : '';
  } catch (e) { return ''; }
}

module.exports = { C, px, runTest, speed, stopAll, fehler, request, connect, Conn, tunnel, basic, open, htmlState, PxErr };
