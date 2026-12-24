'use strict';
// Fuehrt einen ganzen Testlauf aus (Gegenstueck zu ProxyRunner.java). Die Oberflaeche bekommt nur
// Zwischenstaende. So laeuft der Test auch weiter, wenn das Fenster zu oder versteckt ist.
const core = require('./core');
const OFFLINE_MAX = 10 * 60e3, PULSE = 8000;

class Runner {
  /** emit(ereignis): Zwischenstand fuer die Oberflaeche; change(lauf): fuer Taskleiste und Mitteilungen */
  constructor(emit, change) { this.emit = emit || (() => {}); this.change = change || (() => {}); this.cur = null; }

  /** o: id, items [{key,type,host,port,user,pass}], opt (Einstellungen), par, goal {n,max,https,cc} */
  async start(o) {
    if (this.cur && this.active(this.cur)) throw new Error('Es läuft schon ein Test.');
    const c = this.cur = {
      id: String(o.id), items: o.items || [], opt: o.opt || {}, par: Math.max(1, Math.min(200, Number(o.par) || 30)), goal: o.goal || null,
      ctx: new core.Ctx(), net: new core.Ctx(), state: 'start', log: [], sent: 0, act: new Set(), redo: [], next: 0,
      done: 0, ok: 0, bad: 0, hits: 0, t0: Date.now(), paused: false, lastOk: Date.now(), lastGood: 0
    };
    c.env = await core.environment(c.net);
    if (c.state !== 'start') return { stopped: true };
    if (!c.env.online) { c.state = 'offline'; return { offline: true }; }
    c.state = 'run'; c.lastOk = Date.now();
    c.pulse = setInterval(() => this.pulse(c), PULSE);
    this.fill(c); this.change(c);
    return { ok: true, ip: c.env.ip };
  }
  active(c) { return c.state === 'start' || c.state === 'run'; }

  fill(c) {
    while (c.state === 'run' && !c.paused && c.act.size < c.par) {
      const i = c.redo.length ? c.redo.shift() : c.next < c.items.length ? c.next++ : -1;
      if (i < 0) break;
      this.one(c, i);
    }
    if (c.state === 'run' && !c.paused && !c.act.size && !c.redo.length && c.next >= c.items.length) this.tail(c);
    this.soon(c);
  }
  async one(c, i) {
    const x = c.items[i]; c.act.add(i);
    let r;
    try { r = await core.runTest(c.ctx, Object.assign({}, c.opt, { type: x.type, host: x.host, port: x.port, user: x.user, pass: x.pass }), c.env); }
    catch (e) { r = { ok: false, error: core.fehler(e) }; }
    c.act.delete(i);
    if (c.state !== 'run') return;
    if (!r.ok && c.paused) { c.redo.push(i); return; } // waehrend das Internet weg war: spaeter nochmal
    if (r.ok) c.lastGood = c.lastOk = Date.now();
    else if (Date.now() - c.lastOk > 3000) this.pulse(c, true); // nur noch Fehlschlaege: liegt es am eigenen Internet?
    const hit = !!(r.ok && c.goal && this.fits(c.goal, r));
    c.log.push({ i, k: x.key, r, t: Date.now(), it: hit ? x : undefined });
    c.done++; if (r.ok) c.ok++; else c.bad++;
    if (hit && ++c.hits >= c.goal.n) { this.end(c, 'end'); return; }
    this.fill(c);
  }
  fits(g, r) { return r.html !== 'bad' && r.cert !== 'bad' && !r.weak && (!g.max || r.ms <= g.max) && (!g.https || r.https === true) && (!g.nodc || (!!r.kind && r.kind !== 'dc')) && (!g.cc || r.cc === g.cc); }

  /** Ist das eigene Internet noch da? Sonst gaelten ploetzlich alle Proxys als tot. */
  async pulse(c, now) {
    if (c.pulsing || c.state !== 'run' || (!now && !c.paused && Date.now() - c.lastOk < PULSE)) return;
    c.pulsing = true;
    const t = Date.now(), ok = await core.online(c.net);
    c.pulsing = false;
    if (c.state !== 'run') return;
    if (ok) {
      c.lastOk = t;
      if (c.paused) { c.paused = false; await c.env.refresh(true); if (c.state === 'run') { this.fill(c); this.change(c); } }
    } else if (!c.paused) this.pause(c);
    else if (Date.now() - c.pausedAt > OFFLINE_MAX) this.end(c, 'offline');
  }
  pause(c) {
    c.paused = true; c.pausedAt = Date.now();
    for (const e of c.log.slice()) if (e.r && !e.r.ok && !e.undone && e.t > c.lastOk - 2000) { // Ergebnisse seit der letzten sicheren Verbindung zuruecknehmen
      e.undone = true; c.log.push({ i: e.i, k: e.k, back: 1 }); c.done--; c.bad--; c.redo.push(e.i);
    }
    this.soon(c); this.change(c);
  }
  async tail(c) { // Die letzten Fehlschlaege nur glauben, wenn das Internet noch da ist
    if (c.tailing) return;
    if (c.log.some(e => e.r && !e.r.ok && !e.undone && e.t >= c.lastOk)) {
      c.tailing = true; const ok = await core.online(c.net); c.tailing = false;
      if (c.state !== 'run' || c.paused) return;
      if (!ok) { this.pause(c); return; }
      if (c.act.size || c.redo.length) return; // inzwischen geht es schon weiter
    }
    this.end(c, 'end');
  }
  end(c, state) {
    if (!this.active(c)) return;
    c.state = state; clearInterval(c.pulse); c.ctx.stop(); c.net.stop(); c.act.clear();
    clearTimeout(c.timer); c.timer = null; this.flush(c); this.change(c);
  }
  stop() { if (this.cur) this.end(this.cur, 'stop'); }

  soon(c) { if (!c.timer && c.state === 'run') c.timer = setTimeout(() => { c.timer = null; this.flush(c); this.change(c); }, 300); }
  flush(c) { this.emit(this.view(c, c.sent)); c.sent = c.log.length; }
  view(c, from) {
    return {
      id: c.id, state: c.state, wait: c.paused, total: c.items.length, done: c.done, ok: c.ok, bad: c.bad, hits: c.hits, goal: c.goal ? c.goal.n : 0, ip: c.env ? c.env.ip : '',
      from, seq: c.log.length, act: [...c.act].map(i => c.items[i].key),
      res: c.log.slice(from).map(e => (e.back ? { k: e.k, back: 1 } : { k: e.k, r: e.r, t: e.t, it: e.it }))
    };
  }
  /** Stand ab Eintrag "since": holt nach, was verpasst wurde. */
  status(since) { const c = this.cur; return c ? this.view(c, Math.max(0, Math.min(c.log.length, Number(since) || 0))) : { id: '', state: '' }; }
}
module.exports = Runner;
