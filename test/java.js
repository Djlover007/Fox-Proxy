'use strict';
// Spricht mit der Android-Technik (Bruecke.java in einer normalen Java-Umgebung), damit dieselben Pruefungen wie unter Windows laufen.
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), W = require('./welt.js');
const ROOT = path.join(__dirname, '..'), OUT = path.join(require('os').tmpdir(), 'foxjava'), env = Object.assign({}, process.env); delete env.JAVA_TOOL_OPTIONS; delete env._JAVA_OPTIONS;
const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
execFileSync('javac', ['-nowarn', '-Xlint:-options', '-source', '8', '-target', '8', '-encoding', 'UTF-8', '-d', OUT, ...files(path.join(__dirname, 'java')), ...['ProxyCore', 'ProxyRunner', 'LocalRelay'].map(f => path.join(ROOT, f + '.java'))], { env, stdio: ['ignore', 'ignore', 'inherit'] });
const p = spawn('java', [...(process.env.ECHT ? [] : ['-Djavax.net.ssl.trustStore=' + W.jks(), '-Djavax.net.ssl.trustStorePassword=changeit']), '-Dsun.net.inetaddr.ttl=0', '-cp', OUT, 'de.foxproxy.app.Bruecke'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
let n = 0, buf = ''; const wait = new Map(), ev = [];
p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (o.ev) { ev.push(o.ev); continue; } const w = wait.get(o.id); wait.delete(o.id); if (w) o.e ? w[1](new Error(o.e)) : w[0](o.r); } });
const call = (m, o) => new Promise((a, b) => { const id = ++n; wait.set(id, [a, b]); p.stdin.write(JSON.stringify(Object.assign({ id, m }, o)) + '\n'); });
const echt = new WeakSet(); let c = 0;
class Ctx { constructor() { this.id = ++c; this.socks = { size: 0 }; this.kids = { size: 0 }; } stop() { return call('stop', { ctx: this.id }); } }
module.exports = { C: {}, Ctx, call, ev, set: o => call('set', { c: o }), environment: async x => { const e = await call('env', { ctx: x.id }); echt.add(e); return e; },
  runTest: (x, a, e) => call('test', Object.assign({ ctx: x.id, a }, echt.has(e) ? { h: e.h } : { env: { ips: e.ips, html: e.html, tls: e.tls, refresh: !!e.refresh && !echt.has(e) && e.at === 0 } })) };
