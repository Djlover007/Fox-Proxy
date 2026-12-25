'use strict';
// Zertifikate fuer alte Handys (OldCerts.java): eigene Testrechner und Ordner mit den Zertifikaten. Direkt gestartet: Pruefung in normalem Java
const https = require('https'), fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process'), W = require('./welt.js');
const ROOT = path.join(__dirname, '..');
/** Legt gut.pem, name.pem und isrg-root-x1.pem in den Ordner und startet den Rechner, dessen Zertifikat nur fuer example.org gilt */
async function start(dir) {
  fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(W.ca(), dir + '/gut.pem'); fs.copyFileSync(path.join(ROOT, 'isrg-root-x1.pem'), dir + '/isrg-root-x1.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', dir + '/name.key', '-out', dir + '/name.pem', '-days', '30', '-subj', '/CN=example.org', '-addext', 'subjectAltName=DNS:example.org'], { stdio: 'ignore' });
  await W.listen(https.createServer({ key: fs.readFileSync(dir + '/name.key'), cert: fs.readFileSync(dir + '/name.pem') }, (q, r) => r.end('ok')), 8603);
}
module.exports = { start };
if (require.main === module) (async () => {
  const dir = fs.mkdtempSync(os.tmpdir() + '/certs'), env = Object.assign({}, process.env); if (!process.env.MIT_PROXY) { delete env.JAVA_TOOL_OPTIONS; delete env._JAVA_OPTIONS; }
  await W.start(); await start(dir); execFileSync('javac', ['-nowarn', '-encoding', 'UTF-8', '-d', dir, ROOT + '/OldCerts.java', __dirname + '/CertProbe.java'], { env, stdio: ['ignore', 'inherit', 'ignore'] });
  const o = await new Promise(ok => require('child_process').execFile('java', ['-cp', dir, 'de.foxproxy.app.CertProbe', dir, '127.0.0.1'], { env, timeout: 90000 }, (e, a, b) => ok(a + (e ? '\nFEHLT ' + e.message + b : ''))));
  console.log(o); process.exit(/FEHLT/.test(o) || !/^ok/m.test(o) ? 1 : 0);
})();
