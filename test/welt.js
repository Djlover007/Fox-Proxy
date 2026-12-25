'use strict';
// Kleine Testwelt: eigene Pruefdienste und Proxys mit bekannten Eigenschaften.
// Direkte Anfragen kommen von 127.0.0.1 ("eigene IP" 198.51.100.7), Proxys gehen ueber 127.0.0.2 hinaus ("203.0.113.50").
const net = require('net'), http = require('http'), https = require('https'), tls = require('tls'), dgram = require('dgram'), fs = require('fs'), { execFileSync } = require('child_process');
const DIR = process.env.WELT_DIR || require('os').tmpdir() + '/foxwelt';
const OWN = '198.51.100.7', EXIT = '203.0.113.50';
const st = { hits: {}, seite: [], stun: 0, stunVon: [], geoAn: true, traceAn: true, meAn: true, judgeAn: true, html: '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>\n', own: OWN, laengste: {}, verz: 0, login: [] };
const map = a => { a = String(a).replace('::ffff:', ''); return a === '127.0.0.1' || a === '::1' ? st.own : a === '127.0.0.2' ? EXIT : a; };
function cert(name) {
  fs.mkdirSync(DIR, { recursive: true }); const k = `${DIR}/${name}.key`, c = `${DIR}/${name}.pem`;
  if (!fs.existsSync(c)) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:10.0.2.2'], { stdio: 'ignore' });
  return { key: fs.readFileSync(k), cert: fs.readFileSync(c) };
}
function dienst(q, r) {
  const ip = map(q.socket.remoteAddress), u = new URL(q.url, 'http://x'), p = u.pathname; st.hits[p] = (st.hits[p] || 0) + 1;
  const go = (code, type, body, h) => setTimeout(() => { r.writeHead(code, Object.assign({ 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }, h)); r.end(body); }, st.verz);
  if (p === '/geo') return st.geoAn ? go(200, 'application/json', JSON.stringify({ status: 'success', country: 'Deutschland', countryCode: 'DE', city: 'Reichenbach', isp: 'Test-ISP', mobile: false, proxy: true, hosting: true, query: ip })) : st.geoAn === null ? 0 : q.socket.destroy();
  if (p === '/trace') return st.traceAn ? go(200, 'text/plain', `fl=1\nh=x\nip=${ip}\nts=1\nloc=NL\ntls=off\n`) : q.socket.destroy();
  if (p === '/me') return st.meAn ? go(200, 'text/plain', ip + '\n') : q.socket.destroy();
  if (p === '/ok') return st.meAn ? go(204, 'text/plain', '') : q.socket.destroy();
  if (p === '/html') return go(200, 'text/html', st.html);
  if (p === '/judge') { if (!st.judgeAn) return q.socket.destroy(); // wie httpbin hinter einem Lastverteiler
    const h = {}; for (const k in q.headers) if (!['host', 'connection'].includes(k)) h[k.replace(/(^|-)(\w)/g, (m, a, b) => a + b.toUpperCase())] = q.headers[k];
    h['X-Forwarded-For'] = (q.headers['x-forwarded-for'] ? q.headers['x-forwarded-for'] + ', ' : '') + ip; h['X-Forwarded-Port'] = '80'; h['X-Forwarded-Proto'] = 'http';
    return go(200, 'application/json', JSON.stringify({ args: {}, headers: h, origin: h['X-Forwarded-For'] }, null, 2)); }
  if (p === '/azenv') return go(200, 'text/html', '<html><body><h1>PHP Proxy Judge</h1>\n<pre>\n' + Object.keys(q.headers).map(k => 'HTTP_' + k.toUpperCase().replace(/-/g, '_') + ' = ' + q.headers[k]).join('\n') + `\nREMOTE_ADDR = ${ip}\nREQUEST_METHOD = GET\n</pre></body></html>`);
  if (p === '/big') { const n = +u.searchParams.get('bytes') || +u.search.replace(/\D/g, '') || 1e6; r.writeHead(200, { 'Content-Length': n }); return r.end(Buffer.alloc(n)); }
  if (p === '/liste') return go(200, 'text/plain', st.liste || '');
  if (p === '/seite') { st.seite.push({ ip, cookie: q.headers.cookie || '' }); return go(200, 'text/html', `<!doctype html><title>Testseite</title><meta name=viewport content="width=device-width"><h1 id=ip>${ip}</h1><p id=c>${q.headers.cookie || 'kein Cookie'}</p>`, { 'Set-Cookie': 'fuchs=' + st.seite.length + '; Max-Age=86400' }); }
  // Versucht auf vielen Wegen, ueber WebRTC am Proxy vorbei nach draussen zu kommen
  if (p === '/rtc') { const h = u.searchParams.get('h'), innen = "try{parent.innen(NAME,window.RTCPeerConnection||window.webkitRTCPeerConnection)}catch(e){}"; return go(200, 'text/html', `<!doctype html><title>rtc</title><meta name=viewport content="width=device-width"><pre id=o style="white-space:pre-wrap">laeuft</pre>
<script>const o=document.getElementById('o'),c=[],an=[],aus=[];async function v(n,K){try{if(!K){aus.push(n);return}an.push(n);const p=new K({iceServers:[{urls:'stun:${h}:8400'}]});p.createDataChannel('x');p.onicecandidate=e=>{if(e.candidate)c.push(e.candidate.candidate.split(' ').slice(4,8).join(' '))};await p.setLocalDescription(await p.createOffer())}catch(e){an.push(n+':'+e)}}
const R=w=>w&&(w.RTCPeerConnection||w.webkitRTCPeerConnection);window.innen=v;v('Seite',R(window));</script>
<iframe name=fest></iframe><script>v('fester Rahmen sofort ueber window[0]',R(window[0]))</script>
<iframe id=f1 srcdoc="<script>${innen.replace('NAME', "'Skript im srcdoc'")}</script>"></iframe><iframe id=f2 src="/leer?rtc=1"></iframe><iframe id=f3 sandbox="allow-scripts" src="/leer?rtc=2"></iframe>
<script>const B=document.body,neu=()=>{const f=document.createElement('iframe');return f};let f;
B.appendChild(f=neu());v('appendChild contentWindow',R(f.contentWindow));B.appendChild(neu());v('appendChild window[n]',R(window[window.length-1]));B.append(neu());v('append frames[n]',R(frames[frames.length-1]));B.insertBefore(neu(),B.firstChild);v('insertBefore window[0]',R(window[0]));
B.insertAdjacentHTML('beforeend','<iframe name=ix></iframe>');v('insertAdjacentHTML Name',R(window.ix));const d=document.createElement('div');B.appendChild(d);d.innerHTML='<iframe name=iy></iframe>';v('innerHTML Name',R(window.iy));d.outerHTML='<div><iframe name=iz></iframe></div>';v('outerHTML Name',R(window.iz));
const fr=document.createDocumentFragment();fr.appendChild(neu());B.appendChild(fr);v('Fragment',R(window[window.length-1]));document.write('<iframe name=iw></iframe>');v('document.write Name',R(window.iw));B.appendChild(f=neu());v('contentDocument',R(f.contentDocument.defaultView));f.contentDocument.write('<script>${innen.replace('NAME', "\\'Skript in leerem Rahmen\\'")}<\\/script>');f.contentDocument.close();
B.appendChild(f=neu());v('open() im Rahmen',R(f.contentDocument.open()&&f.contentWindow));f=document.createElement('object');f.data='about:blank';B.appendChild(f);v('object',R(f.contentWindow));f=neu();f.src='javascript:${innen.replace('NAME', "%22javascript:%22").replace(/"/g, '')}';B.appendChild(f);
f=neu();f.src=URL.createObjectURL(new Blob(['<script>${innen.replace('NAME', "\\'Skript im Blob\\'")}<\\/script>'],{type:'text/html'}));B.appendChild(f);window.addEventListener('message',e=>{if(e.data==='hallo')v('postMessage-Quelle',R(e.source))});B.appendChild(f=neu());{const s=document.createElement('script');s.textContent="top.postMessage('hallo','*')";f.contentDocument.body.appendChild(s)}
setTimeout(()=>{v('spaeter window[1]',R(window[1]));let n=0;for(let i=0;i<window.length;i++)try{if(R(window[i]))n++}catch(e){}v('spaeter alle: '+n,n?R([...Array(window.length)].map((_,i)=>window[i]).find(w=>{try{return R(w)}catch(e){}})):0)},1500);
setTimeout(()=>{o.textContent='fertig '+JSON.stringify({c,an,aus:aus.length})},5500);</script>`); }
  if (p === '/leer') { const n = u.searchParams.get('rtc'); return go(200, 'text/html', n === '1' ? `<p>leer<script>parent.innen('Skript auf eigener Seite im Rahmen',window.RTCPeerConnection)</script>` : n === '2' ? `<p>leer<script>if(window.RTCPeerConnection){const p=new RTCPeerConnection({iceServers:[{urls:'stun:'+location.hostname+':8400'}]});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))}</script>` : '<p>leer</p>'); }
  if (p === '/401') { st.login.push(q.headers.authorization || ''); return go(401, 'text/html', '<h1>Anmeldung</h1>', { 'WWW-Authenticate': 'Basic realm="Seite"' }); }
  if (p === '/speicher') return go(200, 'text/html', `<!doctype html><title>Speicher</title><meta name=viewport content="width=device-width"><p id=o></p><script>o.textContent='alt='+(localStorage.fuchs||'nichts')+' cookie='+(document.cookie||'keiner');localStorage.fuchs='da';document.cookie='js=1;max-age=9999'</script>`);
  go(404, 'text/plain', 'nein');
}
const servers = [];
const listen = (s, port) => new Promise((ok, no) => { s.on('error', no); s.listen(port, '0.0.0.0', () => { servers.push(s); ok(); }); });
const out = (host, port, cb) => { const s = net.connect({ host: ['localhost', '10.0.2.2'].includes(host) ? '127.0.0.1' : host, port, localAddress: /^(localhost|127\.|10\.0\.2\.2)/.test(host) ? '127.0.0.2' : undefined }, cb); s.on('error', () => {}); return s; };
const passt = (o, q) => { const c = Buffer.from(String(q.headers['proxy-authorization'] || '').replace(/^Basic /, ''), 'base64') + ''; return typeof o.auth === 'function' ? o.auth(c) : c === o.auth; };
/** o: auth (Text oder Funktion), via, xff(ip => wert), tamper, mitm, noConnect, redirect, slow */
function httpProxy(o = {}) {
  const s = http.createServer((q, r) => {
    const go = () => {
      if (o.auth && !passt(o, q)) { r.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="t"' }); return r.end(); }
      if (!/^http:/.test(q.url)) { r.writeHead(400); return r.end(); }
      if (o.redirect) { r.writeHead(302, { Location: 'http://werbung.example/' }); return r.end(); }
      const u = new URL(q.url), h = Object.assign({}, q.headers); delete h['proxy-authorization']; delete h['proxy-connection'];
      if (o.via) h.via = '1.1 testproxy'; if (o.xff) h['x-forwarded-for'] = o.xff(map(q.socket.remoteAddress));
      const lokal = ['localhost', '127.0.0.1', '10.0.2.2'].includes(u.hostname);
      const x = http.request({ host: lokal ? '127.0.0.1' : u.hostname, port: u.port || 80, path: u.pathname + u.search, method: q.method, headers: h, localAddress: lokal ? '127.0.0.2' : undefined, agent: false }, a => {
        if (!o.tamper || !/html/.test(a.headers['content-type'] || '')) { r.writeHead(a.statusCode, a.headers); return a.pipe(r); }
        let b = ''; a.on('data', d => b += d); a.on('end', () => { b = b.replace(/<\/body>/i, '<script src="http://werbung.example/w.js"></script></body>'); const h2 = Object.assign({}, a.headers); delete h2['content-length']; r.writeHead(a.statusCode, h2); r.end(b); });
      });
      x.on('error', () => { r.writeHead(502); r.end('Bad Gateway'); }); q.pipe(x);
    };
    o.slow ? setTimeout(go, o.slow) : go();
  });
  s.on('connect', (q, c, head) => {
    c.on('error', () => {});
    if (o.auth && !passt(o, q)) return c.end('HTTP/1.1 407 Auth\r\n\r\n');
    if (o.noConnect) return c.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const [h, p] = q.url.split(/:(?=\d+$)/);
    if (o.mitm) { c.write('HTTP/1.1 200 OK\r\n\r\n'); const t = new tls.TLSSocket(c, Object.assign({ isServer: true }, cert('boese'))); t.on('error', () => {}); return t.on('data', () => t.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi')); }
    const go = () => { const t = out(h.replace(/[\[\]]/g, ''), +p, () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) t.write(head); c.pipe(t); t.pipe(c); }); t.on('close', () => c.destroy()); c.on('close', () => t.destroy()); };
    o.slow ? setTimeout(go, o.slow) : go();
  });
  return s;
}
function socks5(o = {}) {
  return net.createServer(c => { let step = 0; c.on('error', () => {});
    c.on('data', function f(d) {
      if (step === 0) { if (d[0] !== 5) return c.destroy(); const m = d.subarray(2, 2 + d[1]); if (o.auth && !m.includes(2)) return c.end(Buffer.from([5, 255])); step = o.auth ? 1 : 2; return c.write(Buffer.from([5, o.auth ? 2 : 0])); }
      if (step === 1) { const u = d.subarray(2, 2 + d[1]) + '', p = d.subarray(3 + d[1], 3 + d[1] + d[2 + d[1]]) + ''; const ok = typeof o.auth === 'function' ? o.auth(u + ':' + p) : u + ':' + p === o.auth; step = 2; c.write(Buffer.from([1, ok ? 0 : 1])); if (!ok) c.end(); return; }
      c.removeListener('data', f); c.pause(); const h = d[3] === 3 ? d.subarray(5, 5 + d[4]) + '' : [...d.subarray(4, 8)].join('.'), port = d.readUInt16BE(d[3] === 3 ? 5 + d[4] : 8);
      const t = out(h, port, () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(t); t.pipe(c); }); t.on('error', () => c.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]))); t.on('close', () => c.destroy()); c.on('close', () => t.destroy());
    }); });
}
function socks4() {
  return net.createServer(c => { c.on('error', () => {}); c.once('data', d => {
    if (d[0] !== 4) return c.destroy(); c.pause(); let h = [...d.subarray(4, 8)].join('.'); const port = d.readUInt16BE(2), z = d.indexOf(0, 8); if (/^0\.0\.0\.[1-9]/.test(h)) h = d.subarray(z + 1, d.indexOf(0, z + 1)) + '';
    const t = out(h, port, () => { c.write(Buffer.from([0, 0x5a, 0, 0, 0, 0, 0, 0])); c.pipe(t); t.pipe(c); }); t.on('close', () => c.destroy()); c.on('close', () => t.destroy());
  }); });
}
const P = { sauber: 8301, anonym: 8302, offen: 8303, http_pw: 8304, werbung: 8305, mitm: 8306, socks5: 8307, socks5_pw: 8308, socks4: 8309, tropf: 8310, stumm: 8311, ohne_https: 8312, zu: 8313, umleitung: 8314, langsam: 8315, fremd: 8316, einzeln: 4145, einzeln_h: 8317, wackelig: 8318, haenger: 8319, webserver: 8320 };
async function start() {
  const S = 8200, T = 8243;
  await listen(http.createServer(dienst), S); await listen(http.createServer(dienst), 8450); await listen(https.createServer(cert('gut'), dienst), T);
  await listen(httpProxy(), P.sauber); await listen(httpProxy({ via: true }), P.anonym); await listen(httpProxy({ via: true, xff: ip => ip }), P.offen);
  await listen(httpProxy({ auth: 'bob:geh%eim' }), P.http_pw); await listen(httpProxy({ tamper: true }), P.werbung); await listen(httpProxy({ mitm: true }), P.mitm);
  await listen(socks5(), P.socks5); await listen(socks5({ auth: 'bob:geheim' }), P.socks5_pw); await listen(socks4(), P.socks4);
  await listen(net.createServer(c => { c.on('error', () => {}); const t = setInterval(() => { try { c.write('H'); } catch (e) {} }, 700); c.on('close', () => clearInterval(t)); }), P.tropf);
  await listen(net.createServer(c => { c.on('error', () => {}); }), P.stumm); await listen(httpProxy({ noConnect: true }), P.ohne_https);
  await listen(net.createServer(c => { c.on('error', () => {}); c.destroy(); }), P.zu); await listen(httpProxy({ redirect: true }), P.umleitung);
  st.ls = httpProxy({ slow: 900 }); await listen(st.ls, P.langsam); await listen(httpProxy({ via: true, xff: () => '192.0.2.77' }), P.fremd);
  for (const [port, inner] of [[P.einzeln, socks4()], [P.einzeln_h, httpProxy({ slow: 1200 })]]) { let busy = false; await listen(net.createServer(c => { c.on('error', () => {}); if (busy) return c.destroy(); busy = true; c.on('close', () => { busy = false; }); inner.emit('connection', c); }), port); }
  { const inner = httpProxy(); let n = 0; await listen(net.createServer(c => { c.on('error', () => {}); if (n++ % 50) return; inner.emit('connection', c); }), P.wackelig); st.wackeln = () => { n = 0; }; }
  { const inner = httpProxy(); await listen(net.createServer(c => { c.on('error', () => {}); c.once('data', d => { if (/^CONNECT/.test(d)) return; c.unshift(d); inner.emit('connection', c); c.resume(); }); }), P.haenger); } // CONNECT bleibt ohne Antwort
  // Webdienst wie Cloudflare: liefert nur eigene Seiten und sieht dabei die echte IP
  await listen(http.createServer((q, r) => { if (!/\/(trace|html)$/.test(q.url)) { r.writeHead(409); return r.end('error 1001'); } q.url = new URL(q.url).pathname; const s = q.socket; dienst({ socket: { remoteAddress: '127.0.0.1', destroy: () => s.destroy() }, url: q.url, headers: q.headers }, r); }), P.webserver);
  const s = dgram.createSocket('udp4'); s.on('message', (m, ri) => { st.stun++; st.stunVon.push(ri.address); const a = Buffer.alloc(32); a.writeUInt16BE(0x0101, 0); a.writeUInt16BE(12, 2); m.copy(a, 4, 4, 20); a.writeUInt16BE(0x0020, 20); a.writeUInt16BE(8, 22); a[25] = 1; a.writeUInt16BE(ri.port ^ 0x2112, 26); const k = [0x21, 0x12, 0xA4, 0x42]; ri.address.split('.').forEach((x, i) => a[28 + i] = x ^ k[i]); s.send(a, ri.port, ri.address); });
  await new Promise(ok => s.bind(8400, '0.0.0.0', ok)); servers.push(s);
}
/** Adressen der eigenen Dienste, passend zu C in core.js / ProxyCore.java */
const dienste = (h = 'localhost') => ({ GEO: `http://${h}:8200/geo`, TRACE: `http://${h}:8200/trace`, JUDGE: [`http://${h}:8200/judge`, `http://${h}:8200/azenv`], TLS: [`https://${h}:8243/trace`], HTML: `http://${h}:8200/html`, SPEED: [`https://${h}:8243/big?bytes=`, `http://${h}:8200/big?bytes=`], ME: [`http://${h}:8200/trace`, `http://${h}:8200/me`], NET: [[`http://${h}:8200/ok`, '']] });
/** Internet aus und an: Pruefdienste und der langsame Proxy sind dann sofort nicht mehr erreichbar */
async function netz(an) {
  st.meAn = st.geoAn = st.traceAn = an;
  if (!an) { st.ls.close(); if (st.ls.closeAllConnections) st.ls.closeAllConnections(); } else { st.ls = httpProxy({ slow: 900 }); await listen(st.ls, P.langsam); }
}
module.exports = { listen, cert, httpProxy, socks5, start, netz, stop: () => servers.forEach(s => s.close()), st, P, OWN, EXIT, dienste, ca: () => { cert('gut'); return DIR + '/gut.pem'; }, jks: () => { cert('gut'); const f = DIR + '/ts.jks'; if (!fs.existsSync(f)) execFileSync('keytool', ['-importcert', '-noprompt', '-alias', 'gut', '-file', DIR + '/gut.pem', '-keystore', f, '-storepass', 'changeit'], { stdio: 'ignore' }); return f; } };
if (require.main === module) start().then(() => console.log('laeuft', P));
