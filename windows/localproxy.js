'use strict';
// Kleine Zwischenstation auf 127.0.0.1: spricht nach innen HTTP-Proxy ohne Passwort
// und leitet ueber den echten Proxy (HTTP, SOCKS4, SOCKS5, auch mit Anmeldung) weiter.
// Mit mehreren Proxys wechselt sie ab und springt bei Ausfall zum naechsten.
const net = require('net');
const core = require('./core');

class LocalProxy {
  constructor() { this.srv = null; this.socks = new Set(); this.ctx = new core.Ctx(); this.reset({}); }
  reset(o) {
    this.setPool(o.pool || []);
    this.mode = o.mode || 'fail';           // fail: nur bei Ausfall, each: jede Verbindung, time: alle n Minuten
    this.every = Math.max(1, Number(o.every) || 10) * 60e3;
    this.timeout = Math.max(3000, Number(o.timeout) || 10000);
    this.idx = 0; this.since = Date.now(); this.badTill = new Map();
    this.count = 0; this.fails = 0; this.last = '';
  }
  /** Auch im laufenden Betrieb: neue Proxys kommen dazu, entfernte fallen heraus. */
  setPool(list) {
    const cur = this.pool && this.pool[this.idx];
    const pool = list.map(core.px).map(p => { if (p.type === 'auto') p.type = 'http'; return p; });
    const same = (a, b) => a && b && ['type', 'host', 'port', 'user', 'pass'].every(k => a[k] === b[k]);
    this.pool = pool; this.badTill = new Map();
    this.idx = Math.max(0, pool.findIndex(p => same(p, cur)));
  }
  start(o) {
    return this.stop().then(() => new Promise((res, rej) => {
      this.reset(o);
      if (!this.pool.length) return rej(new Error('Keine Proxys ausgewählt'));
      const srv = net.createServer(c => this.client(c));
      srv.once('error', e => rej(new Error(e.code === 'EADDRINUSE' ? 'Port ' + o.port + ' ist schon belegt. Nimm einen anderen.' : e.message)));
      srv.listen(Number(o.port) || 0, '127.0.0.1', () => { this.srv = srv; srv.on('error', () => {}); res(srv.address().port); });
    }));
  }
  stop() {
    for (const s of this.socks) { try { s.destroy(); } catch (e) {} }
    this.socks.clear(); this.ctx.stop(); this.ctx = new core.Ctx();
    const srv = this.srv; this.srv = null;
    return srv ? new Promise(r => srv.close(() => r())) : Promise.resolve();
  }
  status() {
    return { on: !!this.srv, port: this.srv ? this.srv.address().port : 0, size: this.pool.length, mode: this.mode, count: this.count, fails: this.fails, last: this.last };
  }
  track(s) { this.socks.add(s); s.on('close', () => this.socks.delete(s)); s.on('error', () => {}); }

  order() { // Reihenfolge der Versuche fuer diese Verbindung
    const n = this.pool.length, now = Date.now();
    if (!n) return [];
    if (this.mode === 'time' && now - this.since > this.every) { this.idx = (this.idx + 1) % n; this.since = now; }
    const start = this.idx;
    if (this.mode === 'each') this.idx = (this.idx + 1) % n;
    const all = Array.from({ length: n }, (_, i) => (start + i) % n);
    const good = all.filter(i => !(this.badTill.get(i) > now));
    return (good.length ? good : all).slice(0, 4);
  }
  async dial(host, port, plain) {
    let last;
    for (const i of this.order()) {
      const p = this.pool[i];
      if (!p) continue; // Liste wurde gerade gewechselt
      let c = null;
      try {
        const s = await core.connect(this.ctx, p.host, p.port, this.timeout);
        this.ctx.del(s); this.track(s);
        c = new core.Conn(s, this.timeout);
        const forward = plain && p.type.startsWith('http');
        if (!forward) await core.tunnel(c, p, host, port);
        c.free(); c.detach();
        if (c.buf.length) s.unshift(c.buf);
        if (this.mode !== 'each') { if (this.idx !== i) this.since = Date.now(); this.idx = i; }
        this.badTill.delete(i);
        this.last = p.host + ':' + p.port;
        return { s, p, forward };
      } catch (e) {
        if (c) c.close();
        last = e; this.fails++;
        this.badTill.set(i, Date.now() + 60e3);
      }
    }
    throw last || new Error('Kein Proxy erreichbar');
  }
  client(c) {
    this.track(c);
    let buf = Buffer.alloc(0);
    c.setTimeout(30000, () => c.destroy());
    const onData = d => {
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf('\r\n\r\n');
      if (i < 0) { if (buf.length > 65536) c.destroy(); return; }
      c.removeListener('data', onData); c.pause(); c.setTimeout(0);
      this.serve(c, buf.subarray(0, i).toString('latin1').split('\r\n'), buf.subarray(i + 4))
        .catch(e => this.refuse(c, 502, core.fehler(e)));
    };
    c.on('data', onData);
  }
  refuse(c, code, text) {
    const b = Buffer.from('Fox Proxy: ' + text, 'utf8');
    try { c.end(Buffer.concat([Buffer.from('HTTP/1.1 ' + code + ' Fox Proxy\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ' + b.length + '\r\nConnection: close\r\n\r\n'), b])); } catch (e) {}
  }
  async serve(c, lines, rest) {
    const [method, target] = lines[0].split(' ');
    let up;
    if (method === 'CONNECT') {
      const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target || '');
      if (!m) return this.refuse(c, 400, 'Ungültige Anfrage');
      up = await this.dial(m[1], Number(m[2]), false);
      if (c.destroyed) return up.s.destroy();
      c.write('HTTP/1.1 200 Connection established\r\n\r\n');
    } else {
      if (!/^http:\/\//i.test(target || '')) return this.refuse(c, 400, 'Das ist eine Proxy-Adresse, keine Webseite.');
      const u = new URL(target);
      up = await this.dial(u.hostname.replace(/^\[|\]$/g, ''), Number(u.port) || 80, true);
      if (c.destroyed) return up.s.destroy();
      const head = lines.slice(1).filter(l => !/^(proxy-connection|proxy-authorization|connection|keep-alive):/i.test(l));
      head.push('Connection: close');
      if (up.forward && up.p.user) head.push('Proxy-Authorization: Basic ' + core.basic(up.p));
      up.s.write(Buffer.from(method + ' ' + (up.forward ? target : u.pathname + u.search) + ' HTTP/1.1\r\n' + head.join('\r\n') + '\r\n\r\n', 'latin1'));
    }
    this.count++;
    if (rest.length) up.s.write(rest);
    up.s.on('close', () => c.destroy()); c.on('close', () => up.s.destroy());
    c.pipe(up.s); up.s.pipe(c);
  }
}
module.exports = LocalProxy;
