'use strict';
// Waechter: prueft gemerkte Proxys. Gemeldet wird nur, was sicher ist (Gegenstueck zu ProxyWorker.java).
const core = require('./core');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * list: key, type, host, port, user, pass, lastOk, lastT, quiet, abo; prev: Ergebnisse vom letzten Mal; abos: id, url
 * Ergebnis: res (key -> Ergebnis), down und up (Namen fuer die Mitteilung), offline (dann fehlen die Ausfaelle in res)
 */
async function check(ctx, list, o) {
  const res = {}, down = [], up = [], prev = o.prev || {}, env = await core.environment(ctx);
  if (!env.online) return { offline: true, res, down, up };
  const round = async items => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(10, items.length) }, async () => {
      while (i < items.length && !ctx.off) {
        const x = items[i++]; let r;
        try { r = await core.runTest(ctx, Object.assign({}, x, { timeout: o.timeout, anon: false, https: false }), env); } catch (e) { r = { ok: false, error: core.fehler(e) }; }
        r.t = Date.now(); res[x.key] = r;
      }
    }));
  };
  await round(list);
  let bad = list.filter(x => !(res[x.key] || {}).ok), offline = false;
  if (bad.length) { // Ausfall erst glauben, wenn auch der zweite Versuch scheitert und das eigene Internet da ist
    await sleep(o.pause == null ? 15000 : o.pause);
    if (await core.online(ctx)) { await round(bad); bad = bad.filter(x => !(res[x.key] || {}).ok); offline = bad.length > 0 && !(await core.online(ctx)); }
    else offline = true;
    if (offline) for (const x of bad) delete res[x.key];
  }
  const lists = {};
  for (const x of list) {
    const r = res[x.key]; if (!r) continue;
    const p = prev[x.key], wasOk = p && (p.t || 0) >= (x.lastT || 0) ? p.ok !== false : x.lastOk !== false;
    if (r.ok === wasOk || x.quiet) continue;
    const name = x.host + ':' + x.port + (x.tag || '');
    if (r.ok) { up.push(name); continue; }
    const abo = x.abo && (o.abos || []).find(a => a.id === x.abo);
    if (abo && o.getText) { // Anbieter hat den Proxy ausgetauscht: kein Grund fuer Alarm
      if (!(abo.id in lists)) lists[abo.id] = await o.getText(abo.url).catch(() => '');
      if (lists[abo.id].length > 6 && !lists[abo.id].includes(x.host)) { r.gone = true; continue; }
    }
    down.push(name);
  }
  return { offline, res, down, up };
}
module.exports = { check };
