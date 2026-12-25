'use strict';
// Prueft finder.js in Node: Text und JSON in den Formaten echter Anbieter (Beispiele aus deren Dokumentation, Zugangsdaten erfunden)
const F = require('../finder.js');
let bad = 0, n = 0;
const show = l => l.map(x => (x.type || '?') + ' ' + x.host + ':' + x.port + (x.user ? ' ' + x.user + '/' + x.pass : '') + (x.mask ? ' verdeckt' : '') + (x.exp ? ' bis ' + x.exp : '')).join(' | ');
function is(name, got, want) { n++; const g = show(got); if (g !== want) { bad++; console.log('FEHLT ' + name + '\n   ist:  ' + g + '\n   soll: ' + want); } else if (process.argv.includes('-v')) console.log('ok    ' + name); }
const T = (t, o) => F.text(t, o), P = (t, o) => F.text(t, Object.assign({ page: true }, o)), J = (j, o) => F.json(j, Object.assign({ page: true }, o));

// ---------- eine Zeile
is('ip:port', T('45.67.89.10:8080'), 'auto 45.67.89.10:8080');
is('ip:port:user:pass', T('45.67.89.10:8080:fuchs:geheim1'), 'auto 45.67.89.10:8080 fuchs/geheim1');
is('user:pass:ip:port', T('fuchs:geheim1:45.67.89.10:8080'), 'auto 45.67.89.10:8080 fuchs/geheim1');
is('user:pass@ip:port', T('fuchs:geheim1@45.67.89.10:8080'), 'auto 45.67.89.10:8080 fuchs/geheim1');
is('ip:port@user:pass', T('45.67.89.10:8080@fuchs:geheim1'), 'auto 45.67.89.10:8080 fuchs/geheim1');
is('mit Schema', T('socks5://fuchs:geheim1@45.67.89.10:1080\nhttp://45.67.89.11:80/'), 'socks5 45.67.89.10:1080 fuchs/geheim1 | http 45.67.89.11:80');
is('Schema mit Prozentzeichen', T('http://fuchs:ge%40heim@45.67.89.10:8080'), 'http 45.67.89.10:8080 fuchs/ge@heim');
is('Klammeraffe im Passwort', T('fuchs:ge@heim@45.67.89.10:8080'), 'auto 45.67.89.10:8080 fuchs/ge@heim');
is('Strichpunkt am Ende (Proxy-Seller)', T('fuchs:geheim1@45.67.89.10:80;\nfuchs:geheim1@45.67.89.11:80;'), 'auto 45.67.89.10:80 fuchs/geheim1 | auto 45.67.89.11:80 fuchs/geheim1');
is('Domain mit Zugang', T('gate.fuchsproxy.com:7000:kunde-land-de:geheim1'), 'auto gate.fuchsproxy.com:7000 kunde-land-de/geheim1');
is('IPv6', T('[2a01:4f8::1]:8080\nsocks5://a:b@[2a01:4f8::2]:1080'), 'auto 2a01:4f8::1:8080 | socks5 2a01:4f8::2:1080 a/b');
is('Komma-Liste', T('45.67.89.10:80,45.67.89.11:81, 45.67.89.12:82'), 'auto 45.67.89.10:80 | auto 45.67.89.11:81 | auto 45.67.89.12:82');
is('Leerzeichen und Typ', T('45.67.89.10 8080 socks5 DE Elite'), 'socks5 45.67.89.10:8080');
is('Typ dahinter', T('45.67.89.10:1080 SOCKS4 US'), 'socks4 45.67.89.10:1080');
is('Kommentar', T('# 45.67.89.10:80\n; 1\n45.67.89.11:81'), 'auto 45.67.89.11:81');
is('Spalten mit Zugang', T('45.67.89.10;8080;fuchs;geh31mxy'), 'auto 45.67.89.10:8080 fuchs/geh31mxy');
is('Spalten ohne Zugang', T('45.67.89.10;8080;Germany;Berlin'), 'auto 45.67.89.10:8080');
is('Zugang nach Leerzeichen', T('45.67.89.10:8080 fuchs:geh31mxy'), 'auto 45.67.89.10:8080 fuchs/geh31mxy');
is('kein Zugang: Ping', T('45.67.89.10:8080 ping:120ms'), 'auto 45.67.89.10:8080');
is('Standard-Typ', T('45.67.89.10:8080', { type: 'socks5' }), 'socks5 45.67.89.10:8080');
is('doppelt', T('45.67.89.10:8080\n45.67.89.10:8080:a:b\n45.67.89.10:8080'), 'auto 45.67.89.10:8080 a/b');
is('Sitzung im Passwort', T('gate.x-proxy.com:7000:fuchs:pw_country-de_session-aaa1\ngate.x-proxy.com:7000:fuchs:pw_country-de_session-bbb2'), 'auto gate.x-proxy.com:7000 fuchs/pw_country-de_session-aaa1 | auto gate.x-proxy.com:7000 fuchs/pw_country-de_session-bbb2');
is('kaputt', T('999.1.1.1:80\n1.2.3:80\nhallo welt\n45.67.89.10:99999\n45.67.89.10:0'), '');
// ---------- Tabellen als Text
is('CSV mit Kopf', T('ip,port,username,password,country\n45.67.89.10,8080,fuchs,geheim,DE\n45.67.89.11,8081,fuchs,geheim,FR'), 'auto 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8081 fuchs/geheim');
is('CSV in Anfuehrungszeichen', T('"Host";"HTTP Port";"SOCKS5 Port";"Login";"Password";"Expires"\n"45.67.89.10";"8080";"1080";"fuchs";"ge;heim";"2027-03-01 12:00:00"'), 'http 45.67.89.10:8080 fuchs/ge;heim bis 2027-03-01');
is('CSV, SOCKS5 gewuenscht', T('Host;HTTP Port;SOCKS5 Port;Login;Password\n45.67.89.10;8080;1080;fuchs;geheim', { prefer: 'socks5' }), 'socks5 45.67.89.10:1080 fuchs/geheim');
is('kopierte Tabelle', T('IP Address\tPort\tUsername\tPassword\tCountry\n45.67.89.10\t8080\tfuchs\tgeheim\tGermany\n45.67.89.11\t8080\tfuchs\tgeheim\tFrance'), 'auto 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8080 fuchs/geheim');
is('Proxy | Login | Passwort', T('Proxy | Login | Passwort\n45.67.89.10:8080 | fuchs | geheim'), 'auto 45.67.89.10:8080 fuchs/geheim');
is('Zellen untereinander', T('Proxy Address\nPort\nUsername\nPassword\nCountry\n45.67.89.10\n8080\nfuchs\ngeheim\nGermany\n45.67.89.11\n8081\nfuchs\ngeheim\nFrance'), 'auto 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8081 fuchs/geheim');
is('Beschriftet', T('Host: gate.fuchsproxy.com\nPort: 7000\nUsername: kunde1\nPassword: geheim'), 'auto gate.fuchsproxy.com:7000 kunde1/geheim');
is('Beschriftet, Wert darunter', T('Hostname\ngate.fuchsproxy.com\nPort\n7000\nUsername\nkunde1\nPassword\ngeheim\nProtocol\nSOCKS5'), 'socks5 gate.fuchsproxy.com:7000 kunde1/geheim');
is('Zugang einmal fuer alle', T('Username: kunde1\nPassword: geheim\n\n45.67.89.10:8080\n45.67.89.11:8080'), 'auto 45.67.89.10:8080 kunde1/geheim | auto 45.67.89.11:8080 kunde1/geheim');
// ---------- Webseite: nichts erfinden
is('Anmelde-Protokoll', P('Last logins\n84.133.12.5 25 Dec 2026 04:10\n84.133.12.5\t2026-12-24 10:20\tChrome 120.0.0.0\nVersion 10.0.19041.1'), '');
is('Beispiele', P('curl -x http://user:pass@1.2.3.4:8080 https://example.com\n127.0.0.1:24000\n192.168.1.1:80\nproxy.example.com:80:a:b'), '');
is('Domain ohne Zugang', P('gate.fuchsproxy.com:7000\nmain.js:120\n12:30'), '');
is('curl-Beispiel mit echtem Zugang', P('curl -x "http://kunde1:geheim@gate.fuchsproxy.com:7000" https://ipinfo.io'), 'http gate.fuchsproxy.com:7000 kunde1/geheim');
is('verdecktes Passwort', P('IP\tPort\tLogin\tPassword\n45.67.89.10\t8080\tfuchs\t••••••••'), 'auto 45.67.89.10:8080 fuchs/ verdeckt');
is('alles in einer Zeile beschriftet', T('IP: 45.67.89.10 Port: 8080 Login: fuchs Password: geheim'), 'auto 45.67.89.10:8080 fuchs/geheim');
is('mit Komma und Gleichzeichen', T('host=45.67.89.10, port=8080, user=fuchs, pass=geheim'), 'auto 45.67.89.10:8080 fuchs/geheim');
is('Umgebungsvariable', T('HTTP_PROXY=http://fuchs:geheim@45.67.89.10:8080\nexport ALL_PROXY="socks5h://fuchs:geheim@45.67.89.11:1080"'), 'http 45.67.89.10:8080 fuchs/geheim | socks5 45.67.89.11:1080 fuchs/geheim');
is('curl mit -U', P('curl -x isp.us-pr.fuchsproxy.com:8080 -U kunde1:geheim ipinfo.io'), 'auto isp.us-pr.fuchsproxy.com:8080 kunde1/geheim');
is('curl aus der Anleitung', P('curl -x isp.us-pr.fuchsproxy.com:8080 -U USERNAME:PASSWORD ipinfo.io\ncurl -x http://username-ttl-0:password@isp.us-pr.fuchsproxy.com:8080 https://ipinfo.io\ngate.fuchsproxy.com:7000:<user>:<pass>\ngate.fuchsproxy.com:7000:YOUR_USERNAME:YOUR_PASSWORD'), '');
is('Zugang, der nur so aussieht', P('gate.fuchsproxy.com:7000:userx81:pass99w'), 'auto gate.fuchsproxy.com:7000 userx81/pass99w');
is('Plain Proxies', P('res-v2.pr.plainproxies.com:8080:fuchs-country-de-session-482913-ttl-3600:geh31m\nisp.us-pr.plainproxies.com:1339:fuchs-ttl-0:geh31m'), 'auto res-v2.pr.plainproxies.com:8080 fuchs-country-de-session-482913-ttl-3600/geh31m | auto isp.us-pr.plainproxies.com:1339 fuchs-ttl-0/geh31m');
// ---------- JSON echter Anbieter
is('Webshare', J({ count: 2, next: null, previous: null, results: [{ id: 'd-10513', username: 'fuchs', password: 'geheim', proxy_address: '45.67.89.10', port: 8168, valid: true, last_verification: '2027-06-09T23:34:00.095501-07:00', country_code: 'US', city_name: 'New York', created_at: '2022-06-14T11:58:10.246406-07:00' }, { id: 'd-10514', username: 'fuchs', password: 'geheim', proxy_address: '45.67.89.11', port: 8169, valid: true }] }), 'auto 45.67.89.10:8168 fuchs/geheim | auto 45.67.89.11:8169 fuchs/geheim');
is('Proxy-Seller', J({ status: 'success', data: { items: [{ id: 9876, order_id: 123, basket_id: 1, ip: '45.67.89.10', ip_only: '45.67.89.10', protocol: 'HTTP', port_socks: 50101, port_http: 50100, login: 'fuchs', password: 'geheim', auth_ip: '', rotation: '', link_reboot: '#', country: 'Belgium', country_alpha3: 'BEL', status: 'Active', status_type: 'ACTIVE', can_prolong: true, date_start: '23.06.2026', date_end: '23.07.2027', comment: '', auto_renew: 'N', auto_renew_period: '' }] }, errors: [] }), 'http 45.67.89.10:50100 fuchs/geheim bis 2027-07-23');
is('Proxy-Seller, SOCKS5 gewuenscht', J({ data: { ipv4: [{ ip: '45.67.89.10', protocol: 'HTTP', port_socks: 50101, port_http: 50100, login: 'fuchs', password: 'geheim', status_type: 'ACTIVE', date_end: '23.07.2027' }], ipv6: [] } }, { prefer: 'socks5' }), 'socks5 45.67.89.10:50101 fuchs/geheim bis 2027-07-23');
is('IPRoyal', J({ data: [{ id: 420, note: null, product_name: 'Static Residential', plan_name: '30 Days', expire_date: '2027-04-20 10:25:12', status: 'confirmed', location: 'Canada', quantity: 2, questions_answers: [], proxy_data: { ports: { socks5: 12324, 'http|https': 12323 }, proxies: [{ ip: '45.67.89.10', username: 'fuchs', password: 'geheim' }, { ip: '45.67.89.11', username: 'fuchs', password: 'geheim' }] }, auto_extend_settings: null, extended_history: [] }, { id: 419, expire_date: '2024-04-20 10:25:12', status: 'expired', proxy_data: { ports: { socks5: 12324, 'http|https': 12323 }, proxies: [{ ip: '45.67.89.99', username: 'alt', password: 'alt' }] } }], meta: { total: 2 } }), 'http 45.67.89.10:12323 fuchs/geheim bis 2027-04-20 | http 45.67.89.11:12323 fuchs/geheim bis 2027-04-20');
is('IPRoyal, nur Zugangspunkte', J([{ dns: 'proxy.iproyal.com', ips: ['91.239.130.34'], ports: [{ name: 'http|https', port: 12321, alternative_ports: [11200] }, { name: 'socks5', port: 32325 }] }]), '');
is('Proxy-Cheap', J({ proxies: [{ id: 1, status: 'ACTIVE', networkType: 'DATACENTER', authentication: { whitelistedIps: [], username: 'fuchs', password: 'geheim' }, connection: { publicIp: '91.1.1.9', connectIp: '45.67.89.10', ipVersion: 'IPv4', httpPort: 5000, httpsPort: 5000, socks5Port: 5001 }, proxyType: 'HTTP', expiresAt: '2027-02-10 11:50:42', metadata: { ispName: 'x' } }] }), 'http 45.67.89.10:5000 fuchs/geheim bis 2027-02-10');
is('Proxy6', J({ status: 'yes', user_id: '1', balance: '48.80', currency: 'RUB', list_count: 2, list: { 11: { id: '11', ip: '2a00:1838:32:19f:45fb:2640::330', host: '45.67.89.10', port: '7330', user: '5svBNZ', pass: 'iagn2d', type: 'http', country: 'ru', date: '2026-06-19 16:32:39', date_end: '2027-07-12 11:50:41', unixtime: 1466379159, unixtime_end: 1468349441, descr: '', active: '1' }, 14: { id: '14', ip: '2a00:1838:32:198:56ec:2696::386', host: '45.67.89.11', port: '7386', user: 'nV5TFK', pass: '3Itr1t', type: 'socks', date_end: '2027-07-12 11:50:41', active: '1' } } }), 'http 45.67.89.10:7330 5svBNZ/iagn2d bis 2027-07-12 | socks5 45.67.89.11:7386 nV5TFK/3Itr1t bis 2027-07-12');
is('IPFoxy', J({ data: { list: [{ id: 7, host: 'gate.fuchsproxy.com', port: '45001', public_ip: '91.1.1.9', type: 'socks5', area_id: 1, user: 'fuchs', password: 'geheim', expire_time: '' }], page: 1 }, code: 0, msg: 'Success' }), 'socks5 gate.fuchsproxy.com:45001 fuchs/geheim');
is('HighProxies', J({ total: 1, proxies: [{ proxy_id: 726290, proxy_ip: '45.67.89.10', proxy_port: 21290, auth_mode: 'user_pass', user: 'fuchs', pass: 'geheim' }] }), 'auto 45.67.89.10:21290 fuchs/geheim');
is('host und ip (Ausgang)', J({ proxy_list: { fr: [{ type: 'HTTPS', host: 'nl31.fuchsproxy.com', port: 901, country: 'fr', ip: '51.158.253.45', user: 'a', pass: 'b' }] } }), 'http nl31.fuchsproxy.com:901 a/b');
is('fertige Texte in JSON', J({ ok: true, proxies: ['45.67.89.10:8080:fuchs:geheim', '45.67.89.11:8080:fuchs:geheim'] }), 'auto 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8080 fuchs/geheim');
is('Liste in einem Feld', J({ content: '45.67.89.10:8080:fuchs:geheim\n45.67.89.11:8080:fuchs:geheim' }), 'auto 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8080 fuchs/geheim');
is('Zugang eine Ebene hoeher', J({ order: { username: 'fuchs', password: 'geheim', ips: [{ ip: '45.67.89.10', port: 80 }, { ip: '45.67.89.11', port: 80 }] } }), 'auto 45.67.89.10:80 fuchs/geheim | auto 45.67.89.11:80 fuchs/geheim');
is('Zugang in auth', J({ items: [{ address: '45.67.89.10', ports: { http: 8000, socks5: 8001 }, auth: { login: 'fuchs', password: 'geheim' }, valid_until: 1803859200 }] }), 'http 45.67.89.10:8000 fuchs/geheim bis 2027-03-01');
is('GraphQL', J({ data: { me: { username: 'mrfox', email: 'x@y.de', proxies: { edges: [{ node: { host: '45.67.89.10', port: 80, credentials: { username: 'fuchs', password: 'geheim' } } }, { node: { host: '45.67.89.11', port: 80, credentials: { username: 'fuchs', password: 'geheim' } } }] } } } }), 'auto 45.67.89.10:80 fuchs/geheim | auto 45.67.89.11:80 fuchs/geheim');
is('http und socks getrennt', J({ username: 'fuchs', password: 'geheim', http: { host: '45.67.89.10', port: 80, type: 'http' }, socks: { host: '45.67.89.10', port: 81, type: 'socks5' } }), 'http 45.67.89.10:80 fuchs/geheim | socks5 45.67.89.10:81 fuchs/geheim');
is('proxy als Adresse', J([{ proxy: 'http://fuchs:geheim@45.67.89.10:8080' }, { proxy: '45.67.89.11:8080', username: 'fuchs', password: 'geheim' }]), 'http 45.67.89.10:8080 fuchs/geheim | auto 45.67.89.11:8080 fuchs/geheim');
is('Freie Liste (proxifly)', F.json([{ proxy: 'http://45.67.89.10:80', protocol: 'http', ip: '45.67.89.10', port: 80, https: false, anonymity: 'transparent', score: 1 }]), 'http 45.67.89.10:80');
is('Anmelde-Protokoll in JSON', J({ sessions: [{ ip: '84.133.12.5', device: 'Chrome', created_at: '2026-12-25' }], user: { login: 'mrfox', password: null } }), '');
is('abgelaufen', J({ list: [{ ip: '45.67.89.10', port: 80, user: 'a', pass: 'b', status: 'expired' }, { ip: '45.67.89.11', port: 80, user: 'a', pass: 'b', status: 'active' }] }), 'auto 45.67.89.11:80 a/b');
is('verdeckt in JSON', J({ list: [{ ip: '45.67.89.10', port: 80, user: 'a', password: '********' }] }), 'auto 45.67.89.10:80 a/ verdeckt');
is('Port als Text und Zahl', J([{ ip: '45.67.89.10', port: '8080' }, { ip: '45.67.89.11', port: 8080, protocols: ['socks5'] }]), 'auto 45.67.89.10:8080 | socks5 45.67.89.11:8080');
is('any: JSON', F.any('  [{"ip":"45.67.89.10","port":80}]'), 'auto 45.67.89.10:80');
is('any: Text', F.any('45.67.89.10:80'), 'auto 45.67.89.10:80');
// ---------- Datum
for (const [v, w] of [['2027-03-01', '2027-03-01'], ['2027-03-01T10:00:00Z', '2027-03-01'], ['01.03.2027', '2027-03-01'], ['25/12/2027', '2027-12-25'], ['12/25/2027', '2027-12-25'], ['03/04/2027', ''], ['Mar 1, 2027', '2027-03-01'], ['1 March 2027', '2027-03-01'], ['1. März 2027', '2027-03-01'], ['Mon, 1 Mar 2027 10:00', '2027-03-01'], [1803859200, '2027-03-01'], ['1803859200000', '2027-03-01'], ['0', ''], ['', ''], ['nie', ''], [true, '']]) {
  n++; const g = F.day(v); if (g !== w) { bad++; console.log('FEHLT Datum ' + v + ': ist ' + g + ', soll ' + w); }
}
console.log(bad ? bad + ' von ' + n + ' FEHLT' : 'ok, ' + n + ' Pruefungen');
process.exit(bad ? 1 : 0);
