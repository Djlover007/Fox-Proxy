'use strict';
// Nachgebautes GitHub fuer die Update-Suche: kleine Datei am Release (mit Weiterleitung, ohne CORS), Schnittstelle mit
// Stundenlimit, Release noch im Bau. http auf 8600, https (Zertifikat der Testwelt) auf 8601.
const http = require('http'), https = require('https'), W = require('./welt.js');
const NAME = { android: 'FoxProxy.apk', windows: 'FoxProxy-Setup.exe' }, st = {}, log = [];
/** datei: true, false (fehlt) oder eigener Text; api: true, 'limit', 'stumm' (antwortet nie) oder 'kaputt'; fertig: Installationsdatei haengt schon dran */
const reset = o => { Object.assign(st, { ver: 900, datei: true, api: true, fertig: true }, o); log.length = 0; };
reset();
function dienst(q, r) {
  const p = q.url.split('?')[0], cors = { 'Access-Control-Allow-Origin': '*' };
  const js = (c, o, h) => { r.writeHead(c, Object.assign({ 'Content-Type': 'application/json' }, cors, h)); r.end(JSON.stringify(o)); };
  log.push(p);
  let m = /^\/gh\/([\w-]+\/[\w-]+)\/releases\/latest\/download\/(update-(\w+)\.json)$/.exec(p);
  if (m) { if (st.datei === false) { r.writeHead(404); return r.end('Not Found'); } r.writeHead(302, { Location: `/gh/${m[1]}/releases/download/build-${st.ver}/${m[2]}` }); return r.end(); }
  m = /\/releases\/download\/build-\d+\/update-(\w+)\.json$/.exec(p);
  if (m) { r.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return r.end(typeof st.datei === 'string' ? st.datei : JSON.stringify({ version: st.ver, file: NAME[m[1]], size: 4413337, notes: ['Neu aus der Datei', 'Umlaute: äöüß „ja“'] })); }
  if (/^\/api\/[\w-]+\/[\w-]+\/releases\/latest$/.test(p)) {
    if (st.api === 'stumm') return;
    if (st.api === 'limit') return js(403, { message: 'API rate limit exceeded for 198.51.100.7.' }, { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0' });
    if (st.api === 'kaputt') return js(500, {});
    const host = (q.socket.encrypted ? 'https://' : 'http://') + q.headers.host, a = Object.values(NAME).map(name => ({ name, size: 4413337, state: st.fertig ? 'uploaded' : 'starter', browser_download_url: `${host}/gh/Djlover007/Fox-Proxy/releases/download/build-${st.ver}/${name}` }));
    return js(200, { tag_name: 'build-' + st.ver, body: '- Neu aus der Schnittstelle\r\n- Zweiter Punkt\r\n', assets: st.fertig === null ? [] : a });
  }
  js(404, { message: 'Not Found' });
}
let auf = [];
async function start() { auf = [http.createServer(dienst), https.createServer(W.cert('gut'), dienst)]; await W.listen(auf[0], 8600); await W.listen(auf[1], 8601); }
/** GitHub ganz weg: nimmt keine Verbindung mehr an */
async function aus() { await Promise.all(auf.map(s => new Promise(ok => { s.close(ok); if (s.closeAllConnections) s.closeAllConnections(); }))); auf = []; }
module.exports = { st, log, reset, start, aus };
if (require.main === module) start().then(() => console.log('laeuft'));
