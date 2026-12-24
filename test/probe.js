'use strict';
// Einmalige Erkundung: Welche Pruefdienste antworten ueber einfaches HTTP und wie?
const net = require('net'), tls = require('tls');
function get(url, to = 8000) {
  return new Promise(res => {
    const u = new URL(url), s = u.protocol === 'https:' ? tls.connect({ host: u.hostname, port: 443, servername: u.hostname }) : net.connect({ host: u.hostname, port: 80 });
    let b = '', t0 = Date.now(), done = x => { clearTimeout(t); s.destroy(); res(x); };
    const t = setTimeout(() => done('ZEIT ' + b.slice(0, 200)), to);
    s.on('error', e => done('FEHLER ' + e.code + ' ' + e.message));
    s.on(u.protocol === 'https:' ? 'secureConnect' : 'connect', () => s.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.hostname}\r\nUser-Agent: Mozilla/5.0 FoxProxy\r\nAccept: */*\r\nX-Forwarded-For: 198.51.100.7\r\nVia: 1.1 fuchs\r\nConnection: close\r\n\r\n`));
    s.on('data', d => { b += d.toString('latin1'); if (b.length > 6000) done(b); });
    s.on('end', () => done(b));
  }).then(b => ({ b, code: (/^HTTP\/\S+ (\d+)/.exec(b) || [])[1], loc: (/\nlocation: (.*)/i.exec(b) || [])[1], body: b.split('\r\n\r\n').slice(1).join('\n').replace(/\s+/g, ' ') }));
}
const L = {
  'IP und Land': ['http://ip-api.com/json/?fields=status,message,country,countryCode,city,isp,query,proxy,hosting,mobile', 'http://ip-api.com/json/?lang=de&fields=status,country,countryCode,city,isp,org,as,query,proxy,hosting,mobile', 'http://www.cloudflare.com/cdn-cgi/trace', 'http://cloudflare.com/cdn-cgi/trace', 'http://1.1.1.1/cdn-cgi/trace', 'http://one.one.one.one/cdn-cgi/trace', 'http://ipinfo.io/json', 'http://ipwho.is/', 'http://ifconfig.co/json', 'http://api.ipify.org/?format=json', 'http://checkip.amazonaws.com/', 'http://icanhazip.com/', 'http://ipv4.icanhazip.com/'],
  'Kopfzeilen zeigen': ['http://httpbin.org/get', 'http://httpbingo.org/get', 'http://postman-echo.com/get', 'http://eu.httpbin.org/get', 'http://ifconfig.me/all.json', 'http://azenv.net/', 'http://www.proxy-listen.de/azenv.php', 'http://httpheader.net/azenv.php', 'http://proxyjudge.us/', 'http://mojeip.net.pl/asdfa/azenv.php', 'http://pascal.hoez.free.fr/azenv.php', 'http://www.cooleasy.com/azenv.php'],
  'Nur erreichbar?': ['http://connectivitycheck.gstatic.com/generate_204', 'http://www.gstatic.com/generate_204', 'http://www.msftconnecttest.com/connecttest.txt', 'http://detectportal.firefox.com/success.txt', 'http://cp.cloudflare.com/generate_204', 'http://captive.apple.com/hotspot-detect.html'],
  'Feste Seite': ['http://example.com/', 'http://example.org/', 'http://neverssl.com/', 'http://info.cern.ch/hypertext/WWW/TheProject.html'],
  'HTTPS': ['https://api.ipify.org/?format=json', 'https://www.cloudflare.com/cdn-cgi/trace', 'https://checkip.amazonaws.com/', 'https://www.gstatic.com/generate_204'],
  'Tempo': ['https://speed.cloudflare.com/__down?bytes=1000', 'http://speed.cloudflare.com/__down?bytes=1000', 'http://speedtest.tele2.net/1KB.zip', 'http://proof.ovh.net/files/1Mb.dat', 'http://ipv4.download.thinkbroadband.com/5MB.zip', 'http://speed.hetzner.de/100MB.bin', 'http://ash-speed.hetzner.com/100MB.bin']
};
(async () => {
  for (const [n, us] of Object.entries(L)) {
    console.log('\n##### ' + n);
    for (const u of us) { const t = Date.now(), r = await get(u); console.log(`\n${u}\n  -> ${r.code || r.b.slice(0, 120)} ${r.loc ? 'nach ' + r.loc.trim() : ''} ${Date.now() - t} ms  ${r.body.slice(0, 520)}`); }
  }
})();
