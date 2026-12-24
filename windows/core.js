'use strict';
// Proxy-Pruefung fuer Windows (Node). Gleiche Logik wie ProxyCore.java auf Android.
const net = require('net');
const tls = require('tls');
const dns = require('dns').promises;

const C = {
  UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FoxProxy',
  // IP, Land, Anbieter und Art der IP; antwortet ip-api nicht, springt Cloudflare ein
  GEO: 'http://ip-api.com/json/?lang=de&fields=status,country,countryCode,city,isp,query,proxy,hosting,mobile',
  TRACE: 'http://www.cloudflare.com/cdn-cgi/trace',
  // Seiten, die zeigen, welche Kopfzeilen bei ihnen ankommen
  JUDGE: ['http://httpbin.org/get?show_env=1', 'http://azenv.net/', 'http://httpheader.net/azenv.php'],
  TLS: ['https://www.cloudflare.com/cdn-cgi/trace', 'https://checkip.amazonaws.com/'],
  // Feste kleine Seite, die genau fuer den Vergleich "kommt sie unveraendert an?" gedacht ist
  HTML: 'http://captive.apple.com/hotspot-detect.html',
  SPEED: ['https://speed.cloudflare.com/__down?bytes=', 'http://speed.cloudflare.com/__down?bytes='],
  ME: ['https://www.cloudflare.com/cdn-cgi/trace', 'https://api.ipify.org/', 'https://checkip.amazonaws.com/'],
  NET: [['http://cp.cloudflare.com/generate_204', ''], ['http://www.msftconnecttest.com/connecttest.txt', 'Microsoft Connect Test'], ['http://www.gstatic.com/generate_204', '']],
  GAP: 2500 // so lange auf den ersten Dienst warten, bevor der Ersatz mitlaeuft
};

// final: ein anderer Weg hilft nicht (z. B. Passwort fehlt)
class PxErr extends Error { constructor(m, final) { super(m); this.final = !!final; } }
const zeit = () => Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });

function px(a) {
  return {
    type: String(a.type || 'auto').toLowerCase(),
    host: String(a.host || ''),
    port: Number(a.port) || 0,
    user: String(a.user || ''),
    pass: String(a.pass || '')
  };
}

// ---------- Abbruch: jeder Test hat seine eigenen Verbindungen ----------
class Ctx {
  constructor(parent) {
    this.off = !!(parent && parent.off); this.socks = new Set(); this.kids = new Set(); this.parent = parent || null;
    if (parent) parent.kids.add(this);
  }
  add(s) { if (this.off) { s.destroy(); throw new PxErr('Abgebrochen', true); } this.socks.add(s); }
  del(s) { this.socks.delete(s); }
  stop() {
    this.off = true;
    for (const s of this.socks) { try { s.destroy(); } catch (e) {} }
    this.socks.clear();
    for (const k of [...this.kids]) k.stop();
    this.kids.clear();
    if (this.parent) this.parent.kids.delete(this);
  }
}

// ---------- Socket mit gepuffertem Lesen und festem Ende ----------
class Conn {
  constructor(sock, ms) {
    this.s = sock; this.raw = null; this.buf = Buffer.alloc(0); this.ended = false; this.err = null; this.wait = null;
    // Gesamt-Zeitlimit: auch wenn der Proxy nur troepfchenweise antwortet, ist hier Schluss
    this.timer = setTimeout(() => { this.err = zeit(); this.kick(); }, Math.max(1, ms));
    this.attach(sock);
  }
  attach(sock) {
    this.h = {
      data: d => { this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d; this.kick(); },
      end: () => { this.ended = true; this.kick(); },
      close: () => { this.ended = true; this.kick(); },
      error: e => { this.err = this.err || e; this.kick(); }
    };
    for (const k of Object.keys(this.h)) sock.on(k, this.h[k]);
  }
  detach() { // Rohdaten nicht mehr selbst lesen (TLS-Handshake oder Durchreichen)
    for (const k of Object.keys(this.h)) this.s.removeListener(k, this.h[k]);
    this.s.on('error', () => {});
    this.s.pause();
  }
  upgrade(tsock) { // nach TLS-Handshake auf die verschluesselte Verbindung wechseln
    this.raw = this.s; this.s = tsock; this.buf = Buffer.alloc(0); this.ended = false;
    this.attach(tsock);
  }
  free() { clearTimeout(this.timer); } // Verbindung lebt ohne Zeitlimit weiter (Zwischenstation)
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
    clearTimeout(this.timer);
    for (const s of [this.s, this.raw]) if (s) { try { s.destroy(); } catch (e) {} }
  }
}

function connect(ctx, host, port, ms, family) {
  return new Promise((res, rej) => {
    if (ctx.off) return rej(new PxErr('Abgebrochen', true));
    let s;
    try { s = net.connect(family ? { host, port, family } : { host, port }); } catch (e) { return rej(e); }
    ctx.add(s);
    const fin = (f, v) => {
      clearTimeout(t); s.removeListener('error', bad); s.removeListener('close', zu); s.on('error', () => {});
      if (f === rej) { ctx.del(s); s.destroy(); }
      f(v);
    };
    const bad = e => fin(rej, e), zu = () => fin(rej, new PxErr('Abgebrochen', true));
    const t = setTimeout(() => fin(rej, zeit()), Math.max(1, ms));
    s.once('error', bad); s.once('close', zu);
    s.once('connect', () => { s.setNoDelay(true); fin(res, s); });
  });
}

function basic(p) { return Buffer.from(p.user + ':' + p.pass, 'utf8').toString('base64'); }
function code(status) { const n = parseInt(String(status).split(' ')[1], 10); return isNaN(n) ? 0 : n; }
const AUTH = 'Proxy will Benutzername und Passwort (407)';

async function tunnel(c, p, host, port, heard) {
  if (p.type.startsWith('http')) {
    const h = host.includes(':') ? '[' + host + ']' : host;
    c.write('CONNECT ' + h + ':' + port + ' HTTP/1.1\r\nHost: ' + h + ':' + port + '\r\nUser-Agent: ' + C.UA + '\r\n' +
      (p.user ? 'Proxy-Authorization: Basic ' + basic(p) + '\r\n' : '') + '\r\n');
    const st = await c.line();
    if (!st.startsWith('HTTP/')) throw new PxErr('Kein HTTP-Proxy');
    if (heard) heard();
    while ((await c.line()) !== '') { /* Kopfzeilen */ }
    const k = code(st);
    if (k === 407) throw new PxErr(AUTH, true);
    if (k < 200 || k > 299) throw new PxErr('Tunnel abgelehnt (' + k + ')');
  } else if (p.type === 'socks5') {
    const auth = !!p.user;
    c.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
    const v = await c.byte(), m = await c.byte();
    if (v === -1) throw new PxErr(auth ? 'Proxy hat die Verbindung geschlossen' : 'Proxy hat die Verbindung geschlossen (vielleicht Anmeldung nötig)');
    if (v !== 5) throw new PxErr('Kein SOCKS5-Proxy');
    if (heard) heard();
    if (m === 0xFF && !auth) throw new PxErr('SOCKS5 will Benutzername und Passwort', true);
    if (m === 2) {
      if (!auth) throw new PxErr('SOCKS5 will Benutzername und Passwort', true);
      const u = Buffer.from(p.user, 'utf8'), pw = Buffer.from(p.pass, 'utf8');
      c.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([pw.length]), pw]));
      await c.byte();
      if ((await c.byte()) !== 0) throw new PxErr('SOCKS5: Anmeldung abgelehnt', true);
    } else if (m !== 0) throw new PxErr('SOCKS5: keine passende Anmeldeart');
    const h = Buffer.from(host, 'ascii');
    c.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
    if ((await c.byte()) !== 5) throw new PxErr('SOCKS5: falsche Antwort');
    const rep = await c.byte(); await c.byte();
    const at = await c.byte();
    const skip = at === 1 ? 4 : at === 4 ? 16 : at === 3 ? await c.byte() : 0;
    if (rep !== 0) throw new PxErr('SOCKS5: Verbindung abgelehnt (Code ' + rep + ')');
    await c.read(skip + 2);
  } else if (p.type.startsWith('socks4')) {
    const u = Buffer.from(p.user, 'utf8');
    let ip4 = null;
    try { const r = await dns.lookup(host, { family: 4 }); ip4 = r.address.split('.').map(Number); } catch (e) {}
    const head = Buffer.from([4, 1, port >> 8, port & 255]);
    if (ip4) c.write(Buffer.concat([head, Buffer.from(ip4), u, Buffer.from([0])]));
    else c.write(Buffer.concat([head, Buffer.from([0, 0, 0, 1]), u, Buffer.from([0]), Buffer.from(host, 'ascii'), Buffer.from([0])]));
    const v = await c.byte(), st = await c.byte();
    if (v === -1) throw new PxErr('Proxy hat die Verbindung geschlossen');
    if (v !== 0 || st < 0x5A || st > 0x5D) throw new PxErr('Kein SOCKS4-Proxy');
    if (heard) heard();
    if (st !== 0x5A) throw new PxErr('SOCKS4: Verbindung abgelehnt (Code ' + st + ')');
    await c.read(6);
  } else throw new PxErr('Unbekannter Typ ' + p.type);
}

/**
 * Eine Abfrage ueber den Proxy (oder direkt, wenn p fehlt). o.to gilt fuer alles zusammen.
 * o: to, con (nur Verbindungsaufbau), maxBody, headOnly, countOnly, sock + pre (schon offene Verbindung), family, heard
 */
async function request(ctx, p, url, o = {}) {
  const t0 = Date.now() - (o.pre || 0), end = t0 + (o.to || 8000);
  const u = new URL(url), isTls = u.protocol === 'https:', host = u.hostname.replace(/^\[|\]$/g, '');
  const port = u.port ? Number(u.port) : (isTls ? 443 : 80), pathq = (u.pathname || '/') + (u.search || '');
  const forward = !!p && !isTls && p.type.startsWith('http');
  let s = o.sock;
  if (s) ctx.add(s); else s = await connect(ctx, p ? p.host : host, p ? p.port : port, Math.min(o.con || 1e9, end - Date.now()), p ? 0 : o.family);
  const c = new Conn(s, end - Date.now());
  try {
    if (p && !forward) await tunnel(c, p, host, port, o.heard);
    if (isTls) {
      const rest = c.buf;
      c.detach();
      if (rest.length) s.unshift(rest);
      c.upgrade(await new Promise((res, rej) => {
        const t = tls.connect({ socket: s, servername: net.isIP(host) ? undefined : host, ALPNProtocols: ['http/1.1'] });
        const fin = (f, v) => { clearTimeout(tm); t.removeListener('error', bad); s.removeListener('close', zu); if (f === rej) { t.on('error', () => {}); t.destroy(); } f(v); };
        const bad = e => fin(rej, Object.assign(e, { tls: true })), zu = () => bad(new Error('closed'));
        const tm = setTimeout(() => fin(rej, zeit()), Math.max(1, end - Date.now()));
        t.once('secureConnect', () => fin(res, t)); t.once('error', bad); s.once('close', zu);
      }));
    }
    c.write('GET ' + (forward ? url : pathq) + ' HTTP/1.1\r\nHost: ' + u.host + '\r\nUser-Agent: ' + C.UA +
      '\r\nAccept: */*\r\nAccept-Language: de-DE,de;q=0.9\r\nConnection: close\r\n' +
      (forward && p.user ? 'Proxy-Authorization: Basic ' + basic(p) + '\r\n' : '') + '\r\n');
    const r = await readResp(c, o);
    r.ms = Date.now() - t0;
    return r;
  } finally { c.close(); ctx.del(s); }
}

async function readResp(c, { maxBody = 0, headOnly = false, countOnly = false, heard }) {
  const st = await c.line();
  if (!st.startsWith('HTTP/')) throw new PxErr('Kein HTTP in der Antwort');
  if (heard) heard();
  const r = { code: code(st), headers: {}, body: '', bytes: 0, bodyMs: 0 };
  let l;
  while ((l = await c.line()) !== '') { const i = l.indexOf(':'); if (i > 0) r.headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
  if (headOnly) return r;
  const b0 = Date.now(), limit = countOnly ? 64 * 1048576 : maxBody, parts = []; let kept = 0, n = 0;
  const take = buf => { n += buf.length; if (!countOnly && kept < maxBody) { const x = buf.subarray(0, maxBody - kept); parts.push(Buffer.from(x)); kept += x.length; } };
  const flow = async left => { while (left > 0 && (await c.need(1))) { const k = Math.min(left, c.buf.length); take(c.buf.subarray(0, k)); c.buf = c.buf.subarray(k); left -= k; } };
  const te = String(r.headers['transfer-encoding'] || '').toLowerCase(), cl = r.headers['content-length'];
  try {
    if (te.includes('chunked')) {
      while (n < limit) {
        const sz = parseInt((await c.line()).split(';')[0].trim() || '0', 16);
        if (!sz) break;
        await flow(sz); await c.line();
      }
    } else await flow(cl != null ? Math.min(limit, parseInt(cl, 10) || 0) : limit);
  } catch (e) { // Tempo-Messung: was bis zum Zeitlimit ankam, zaehlt. Ohne Laengenangabe reicht auch sonst ein Teil.
    if (!n || !(countOnly || (cl == null && !te))) throw e;
  }
  r.bodyMs = Date.now() - b0; r.bytes = n; r.body = Buffer.concat(parts).toString('utf8');
  return r;
}

// ---------- Mehrere Wege, der erste Erfolg zaehlt ----------
function rank(e) { // Welche Fehlermeldung sagt am meisten?
  const m = String((e && e.message) || '');
  if (/Benutzername|Anmeldung abgelehnt|^Kein Proxy, sondern/.test(m)) return 5;
  if (/Fehler \d|abgelehnt \(/.test(m)) return 4;
  if (m === 'Abgebrochen') return 0;
  return e instanceof PxErr ? 3 : e && e.code === 'ETIMEDOUT' ? 1 : 2;
}
const worse = (a, b) => (!a || rank(b) > rank(a) ? b : a);

/** Startet die Wege nacheinander im Abstand gap (oder sofort, wenn einer scheitert). Bis end muss einer klappen. */
function first(parent, end, gap, jobs) {
  return new Promise((res, rej) => {
    const ctx = new Ctx(parent); let started = 0, failed = 0, done = false, err = null, t = null;
    const fin = (f, v) => { if (done) return; done = true; clearTimeout(t); clearTimeout(lim); ctx.stop(); f(v); };
    const lim = setTimeout(() => fin(rej, err || zeit()), Math.max(1, end - Date.now()));
    const next = () => {
      clearTimeout(t);
      if (done || started >= jobs.length) return;
      const j = jobs[started++];
      Promise.resolve().then(() => j(ctx)).then(v => fin(res, v), e => {
        err = worse(err, e); failed++;
        if (e.final || failed === jobs.length) fin(rej, err); else if (failed === started) next();
      });
      if (started < jobs.length) { if (gap) t = setTimeout(next, gap); else next(); }
    };
    next();
  });
}
/** Hoechstens n gleichzeitig */
async function pool(n, jobs) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) await jobs[i++].run(); }));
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

// ---------- Antworten der Pruefdienste ----------
function parseGeo(r) {
  if (r.code !== 200) return null;
  let j; try { j = JSON.parse(r.body); } catch (e) { return null; }
  if (!j || !j.query || (j.status && j.status !== 'success')) return null;
  return { ip: String(j.query), country: j.country || '', cc: j.countryCode || '', city: j.city || '', isp: j.isp || '',
    kind: j.hosting === true ? 'dc' : j.mobile === true ? 'mobil' : j.hosting === false ? 'privat' : '', known: j.proxy === true };
}
function parseTrace(r) {
  if (r.code !== 200) return null;
  const ip = /^ip=([0-9a-f.:]+)\s*$/mi.exec(r.body), loc = /^loc=([A-Z]{2})\s*$/m.exec(r.body);
  return ip ? { ip: ip[1], cc: loc && loc[1] !== 'XX' ? loc[1] : '' } : null;
}
/** Einheitliche Schreibweise, '' wenn es keine IP ist. */
function norm(ip) {
  ip = String(ip || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/.test(ip)) ip = ip.slice(7);
  if (net.isIPv6(ip)) { try { return new URL('http://[' + ip + ']/').hostname.slice(1, -1); } catch (e) { return ip; } }
  return net.isIPv4(ip) ? ip : '';
}
const isPublic = ip => !/^(10\.|127\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1?$|f[cd]|fe[89ab])/.test(ip);
function ipsIn(t) {
  const out = new Set();
  for (const w of String(t).split(/[^0-9a-f:.]+/i)) { const x = norm(w.replace(/^\.+|\.+$/g, '')) || norm(w.replace(/:\d+$/, '')); if (x) out.add(x); }
  return [...out];
}

const FWD = /^(?:via|forwarded(?:-for)?|x-forwarded(?:-for)?|x-real-ip|(?:x-|true-)?client-ip|(?:x-)?proxy-connection|xroxy-connection|x-proxy-\w+|x-originating-ip|x-remote-(?:ip|addr)|x-bluecoat-via|mt-proxy-id)$/;
/** Was die Zielseite sieht: ihre Gegenstelle und alle Kopfzeilen, die einen Proxy verraten. */
function parseJudge(r) {
  if (r.code !== 200) return null;
  const hdr = []; let ip = '';
  if (/^\s*\{/.test(r.body)) {
    let j; try { j = JSON.parse(r.body); } catch (e) { return null; }
    const h = {}; for (const k of Object.keys(j.headers || {})) h[k.toLowerCase()] = String(j.headers[k]);
    const xs = String(h['x-forwarded-for'] || j.origin || '').split(',').map(x => x.trim()).filter(Boolean);
    ip = norm(xs.pop()); // die letzte Adresse traegt der Lastverteiler der Seite selbst ein
    if (xs.length) hdr.push(['x-forwarded-for', xs.join(', ')]);
    for (const k of Object.keys(h)) if (k !== 'x-forwarded-for' && FWD.test(k)) hdr.push([k, h[k]]);
  } else {
    for (const m of r.body.matchAll(/^\s*(?:<[^>]*>\s*)*([A-Z][A-Z0-9_]{2,40}) *= *(.*?)\s*$/gm)) {
      if (m[1] === 'REMOTE_ADDR') ip = norm(m[2]);
      const k = m[1].startsWith('HTTP_') ? m[1].slice(5).replace(/_/g, '-').toLowerCase() : '';
      if (k && m[2] && FWD.test(k)) hdr.push([k, m[2]]);
    }
  }
  return ip ? { ip, hdr } : null;
}
/** Ohne die eigene IP gibt es kein Urteil: lieber "nicht geprueft" als falsch beruhigen. */
function anonOf(j, own, exit) {
  if (!own.length) return { anon: '' };
  const seen = ipsIn(j.hdr.map(h => h[1]).join(' ')), ex = norm(exit);
  if (own.includes(j.ip) || own.includes(ex) || seen.some(x => own.includes(x))) return { anon: 'transparent' };
  return j.hdr.length ? { anon: 'anonym', fwd: seen.filter(x => isPublic(x) && x !== j.ip && x !== ex) } : { anon: 'elite' };
}
const flat = s => String(s || '').replace(/\s+/g, '').toLowerCase();
const CERT = /CERT|SELF_SIGNED|ISSUER|LEAF_SIGNATURE|ALTNAME/;
const certErr = e => !!(e && e.tls && CERT.test(String(e.code || '')));

// ---------- Eigene Verbindung: Internet da? Welche IP? ----------
async function ownIp(ctx, family, ms) {
  return first(ctx, Date.now() + ms, 1200, C.ME.map(u => async c => {
    const r = await request(c, null, u, { to: ms, maxBody: 2048, family });
    const t = parseTrace(r), ip = norm(t ? t.ip : r.code === 200 ? r.body : '');
    if (!ip) throw new PxErr('Keine IP');
    return ip;
  }));
}
async function online(ctx) {
  try {
    await first(ctx, Date.now() + 6000, 1200, C.NET.map(([u, want]) => async c => {
      const r = await request(c, null, u, { to: 5000, maxBody: 200 });
      if (!(want ? r.code === 200 && r.body.trim() === want : r.code === 204)) throw new PxErr('Keine echte Antwort'); // z. B. Anmeldeseite im Hotel-WLAN
    }));
    return true;
  } catch (e) { return false; }
}
/** Vor dem Test: eigene IPs, Vergleichsseite und ob Zertifikate ohne Proxy stimmen. */
async function environment(ctx) {
  const env = { ips: [], ip: '', online: false, html: '', tls: true, at: 0 };
  await Promise.all([
    ownIp(ctx, 4, 7000).then(ip => { env.ips.push(ip); env.ip = ip; env.online = true; }, e => { if (certErr(e)) env.tls = false; }),
    ownIp(ctx, 6, 3000).then(ip => { env.ips.push(ip); env.online = true; }, () => {}),
    request(ctx, null, C.HTML, { to: 6000, maxBody: 65536 }).then(r => { if (r.code === 200) env.html = r.body; }, () => {})
  ]);
  if (!env.ip) env.ip = env.ips[0] || '';
  if (!env.online) env.online = await online(ctx);
  env.at = Date.now();
  let busy = null;
  /** Nach einem Netzwechsel kann die eigene IP eine andere sein: hoechstens alle 5 s neu fragen. */
  env.refresh = force => {
    if (busy) return busy;
    if (!force && Date.now() - env.at < 5000) return Promise.resolve();
    busy = Promise.all([4, 6].map(f => ownIp(ctx, f, 4000).then(ip => { if (!env.ips.includes(ip)) env.ips.push(ip); if (f === 4) env.ip = ip; }, () => {})))
      .then(() => { env.at = Date.now(); busy = null; });
    return busy;
  };
  return env;
}

// ---------- Pruefung eines Proxys ----------
/**
 * In Gratis-Listen stehen viele Adressen grosser Webdienste (z. B. Cloudflare). Sie liefern Seiten, die dort liegen, auch so
 * aus und sehen dabei unsere eigene IP. Das ist kein Proxy. Im eigenen Netz ist dieselbe IP dagegen normal.
 */
const direct = (g, env) => { const ip = norm(g.ip); return !!env.peer && isPublic(env.peer) && env.ips.includes(ip) && !env.ips.includes(env.peer); };
/** Ueber den Proxy nach IP und Land fragen; heard() meldet, sobald er in seiner Sprache antwortet. */
function geoVia(ctx, p, env, end, con, sock, pre, heard) {
  return first(ctx, end, C.GAP, [C.GEO, C.TRACE].map((url, k) => async c => {
    const r = await request(c, p, url, { to: end - Date.now() + (k ? 0 : pre), con, maxBody: 16384, sock: k ? null : sock, pre: k ? 0 : pre, heard }); // die schon offene Verbindung nutzt der erste Weg
    if (r.code === 407) throw new PxErr(AUTH, true);
    const g = k ? parseTrace(r) : parseGeo(r);
    if (!g) throw new PxErr(r.code === 200 ? 'Unbrauchbare Antwort' : 'Proxy antwortet mit Fehler ' + r.code);
    if (k && direct(g, env)) throw new PxErr('Kein Proxy, sondern ein Webserver');
    return { p, g, ms: r.ms, url, k };
  }));
}
const SOCKSPORT = /^(108\d|108\d\d|414[45]|4153|5678|9050|9150|1337|7497)$/;
/** Typ unbekannt: den wahrscheinlichsten zuerst, die anderen kurz danach dazu. Meldet sich einer, hoeren die anderen auf. */
function detect(ctx, base, env, to, con, sock, pre) {
  if (base.type !== 'auto') return geoVia(ctx, base, env, Date.now() - pre + to, con, sock, pre);
  return new Promise((res, rej) => {
    const types = SOCKSPORT.test(String(base.port)) ? ['socks5', 'socks4', 'http'] : ['http', 'socks5', 'socks4'], subs = [];
    let failed = 0, known = -1, err = null, done = false, t = null;
    const fin = (f, v) => { if (done) return; done = true; clearTimeout(t); subs.forEach(s => s.stop()); f(v); };
    const next = () => {
      clearTimeout(t);
      if (done || known >= 0 || subs.length >= types.length) return;
      const n = subs.length, sub = new Ctx(ctx); subs.push(sub);
      const heard = () => { if (known < 0) { known = n; clearTimeout(t); subs.forEach((s, i) => { if (i !== n) s.stop(); }); } };
      geoVia(sub, Object.assign({}, base, { type: types[n] }), env, Date.now() - (n ? 0 : pre) + to, con, n ? null : sock, n ? 0 : pre, heard).then(v => fin(res, v), e => {
        if (known >= 0 && known !== n) return;
        err = worse(err, e); failed++;
        if (known === n || e.final || ctx.off) fin(rej, err);
        else if (failed === types.length) fin(rej, rank(err) === 3 ? new PxErr('Kein Proxy an dieser Adresse') : err);
        else if (failed === subs.length) next();
      });
      if (subs.length < types.length && !done) t = setTimeout(next, Math.min(1500, to / 4));
    };
    next();
  });
}

/** a: type, host, port, user, pass, timeout, rounds, anon, https, tamper, speed, sites, target */
async function runTest(ctx, a, env) {
  env = env || { ips: [], html: '', tls: true };
  const base = px(a), to = Math.max(1000, Number(a.timeout) || 8000), con = Math.min(to, Math.max(2500, Math.round(to / 2)));
  const rounds = Math.max(1, Math.min(10, Number(a.rounds) || 1)), r = { ok: false }, t0 = Date.now();
  const bad = (stage, e) => { r.stage = stage; r.error = fehler(e); if (rounds > 1) r.rel = '0/' + rounds; if (ctx.off) r.off = true; return r; };

  let sock, d;
  try { sock = await connect(ctx, base.host, base.port, con); } catch (e) { return bad('connect', e); }
  r.connectMs = Date.now() - t0;
  try { d = await detect(ctx, base, { ips: env.ips, peer: norm(sock.remoteAddress) }, to, con, sock, r.connectMs); } catch (e) { return bad('proxy', e); } finally { ctx.del(sock); }
  const p = d.p, put = g => { for (const k of ['ip', 'country', 'cc', 'city', 'isp', 'kind']) if (g[k]) r[k] = g[k]; if (g.known) r.known = true; };
  r.ok = true; r.type = p.type; put(d.g);

  // Alles Weitere gleichzeitig, aber hoechstens drei auf einmal: mehr erlauben viele Proxys nicht
  let lim = Math.min(to, Math.max(4000, d.ms * 5 + 2000)), sum = d.ms, okN = 1; const jobs = [];
  const v6 = net.isIPv6(base.host), own = () => (env.ips.some(x => net.isIPv6(x) === v6) ? env.ips : []);
  /** f liefert true, wenn das Ergebnis feststeht. any: der Proxy hat dabei ueberhaupt geantwortet */
  const job = f => {
    const j = { asked: false, any: false, done: false };
    const ask = (c, url, o) => { j.asked = true; return request(c, p, url, Object.assign({ to: lim, con }, o)).then(x => { j.any = true; return x; }, e => { if (certErr(e) || /^Tunnel abgelehnt/.test(e.message)) j.any = true; throw e; }); };
    j.run = async () => { try { j.done = await f(ask); } catch (e) {} };
    jobs.push(j);
  };
  if (a.https !== false) job(async ask => {
    try {
      await first(ctx, Date.now() + lim, C.GAP, C.TLS.map(u => async c => { const x = await ask(c, u, { maxBody: 2048 }); if (x.code !== 200) throw new PxErr('Antwort ' + x.code); }));
      r.https = true; r.cert = 'ok'; return true;
    } catch (e) {
      if (certErr(e) && env.tls) r.cert = 'bad';
      if (e && e.code === 'ETIMEDOUT') return false; // keine Antwort ist kein Nein
      r.https = false; return certErr(e) || /^Tunnel abgelehnt/.test(e.message);
    }
  });
  if (a.anon !== false) job(async ask => {
    let j = { ip: norm(r.ip), hdr: [] }; // SOCKS fasst Kopfzeilen nicht an, und wer schon die eigene IP zeigt, ist durchschaut
    if (!p.type.startsWith('socks') && !env.ips.includes(j.ip)) j = await first(ctx, Date.now() + lim, C.GAP, C.JUDGE.map(u => async c => { const x = parseJudge(await ask(c, u, { maxBody: 65536 })); if (!x) throw new PxErr('Unbrauchbare Antwort'); return x; }));
    let v = anonOf(j, own(), r.ip);
    if (env.refresh && (!v.anon || (v.fwd && v.fwd.length))) { await env.refresh(); v = anonOf(j, own(), r.ip); }
    if (v.anon) r.anon = v.anon; else r.anonWhy = 'ip';
    if (v.fwd && v.fwd.length) r.fwd = v.fwd.slice(0, 3).join(', ');
    return true;
  });
  if (a.tamper && env.html) job(async ask => { const h = await ask(ctx, C.HTML, { maxBody: 65536 }); if (h.code !== 200) return false; r.html = flat(h.body) === flat(env.html) ? 'ok' : 'bad'; return true; });
  if (d.k) job(async ask => { const g = parseGeo(await ask(ctx, C.GEO, { maxBody: 16384 })); if (g) put(g); return !!g; }); // Anbieter und Art nachreichen
  if (rounds > 1) job(async ask => {
    for (let i = 1; i < rounds && !ctx.off; i++) { try { const x = await ask(ctx, d.url, { maxBody: 16384, to }); if (d.k ? parseTrace(x) : parseGeo(x)) { okN++; sum += x.ms; } } catch (e) {} }
    return true;
  });
  if (Array.isArray(a.sites) && a.sites.length) {
    r.sites = a.sites.map(s => ({ name: s.name, code: 0, ok: false }));
    a.sites.forEach((s, i) => job(async ask => {
      try { const x = await ask(ctx, s.url, { headOnly: true, to }); r.sites[i] = { name: s.name, code: x.code, ms: x.ms, ok: x.code >= 200 && x.code < 400 }; return true; }
      catch (e) { r.sites[i].error = fehler(e); return false; }
    }));
  }
  const target = String(a.target || '');
  if (target.startsWith('http')) job(async ask => {
    try { const x = await ask(ctx, target, { headOnly: true, to }); r.target = { code: x.code, ms: x.ms }; return true; } catch (e) { r.target = { code: 0, error: fehler(e) }; return false; }
  });
  await pool(3, jobs);
  const mute = () => !jobs.some(j => j.any); lim = Math.min(lim, 5000);
  for (const j of jobs) { // was offen blieb, nochmal: diesmal allein
    if (j.done || !j.asked) continue;
    if (ctx.off || Date.now() - t0 > to * 2) break;
    await j.run();
    if (mute()) break;
  }
  const asked = jobs.filter(j => j.asked).length;
  if (asked) { r.asked = asked; r.got = jobs.filter(j => j.any).length; if (!r.got) r.weak = true; } // hat einmal geantwortet und dann nie wieder
  r.ms = Math.round(sum / okN);
  if (rounds > 1) { r.rel = okN + '/' + rounds; r.relOk = okN; r.relN = rounds; }
  // Tempo zuletzt und allein, sonst misst man die anderen Abfragen mit
  if (a.speed && !ctx.off) r.speed = await speed(ctx, p, 1000000, r.https === false);
  if (ctx.off) r.off = true;
  return r;
}

/** Laedt hoechstens 10 s lang. Auch ein langsamer Proxy bekommt so einen Wert. */
async function speed(ctx, p, bytes, plain) {
  let last = null;
  for (const u of plain ? C.SPEED.slice(1) : C.SPEED) {
    try {
      const r = await request(ctx, p, u + bytes, { to: 10000, countOnly: true });
      if (r.code !== 200 || r.bytes < 8192) { last = new PxErr(r.code !== 200 ? 'Testdatei nicht bekommen (' + r.code + ')' : 'Zu langsam zum Messen'); continue; }
      const ms = Math.max(1, r.bodyMs);
      return { ok: true, bytes: r.bytes, ms, kbs: Math.max(1, Math.round(r.bytes / 1024 / (ms / 1000))) };
    } catch (e) { last = e; if (ctx.off) break; }
  }
  return { ok: false, error: last ? fehler(last) : 'Fehler' };
}

module.exports = { C, Ctx, Conn, PxErr, px, connect, tunnel, basic, request, first, runTest, speed, online, environment, fehler, parseGeo, parseTrace, parseJudge, anonOf, norm, ipsIn };
