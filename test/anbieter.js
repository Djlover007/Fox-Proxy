'use strict';
// Nachgebauter Anbieter fuer die Tests: Schnittstelle von Plain Proxies nach docs.plainproxies.com (Stand Dez 2026), dazu
// passende Proxys, die nur mit den dort ausgegebenen Zugangsdaten arbeiten.
const http = require('http'), W = require('./welt.js');
const KEY = 'pp_live_FUCHSGEHEIM0123456789abcdef';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const PORT = { http: 8330, socks5: 8331, seite: 8500 };
const st = { calls: [], gen: 0, host: '127.0.0.1', key: KEY, kaputt: '', plans: [], ips: [], limit: 0 };
function reset() {
  st.key = KEY; st.kaputt = ''; st.calls.length = 0; st.gen = 0; st.limit = 0;
  st.plans = [
    { uuid: '11111111-1111-4111-8111-111111111111', name: 'pp-isp1', type: 'isp', proxy_type: 'dedicated', status: 'active', expires_at: day(23) + 'T10:00:00.000000Z', pw: 'ispgeheim' },
    { uuid: '22222222-2222-4222-8222-222222222222', name: 'pp-res1', type: 'residential', status: 'active', expires_at: day(5) + 'T10:00:00.000000Z', pw: 'resgeheim', traffic: { used: 5.75, total: 10, remaining: 4.25, unit: 'GB', fair_usage: null }, max: 60 },
    { uuid: '33333333-3333-4333-8333-333333333333', name: 'pp-dc1', type: 'datacenter', status: 'expired', expires_at: day(-3) + 'T10:00:00.000000Z', pw: 'dcgeheim', traffic: { used: 0, total: 0, remaining: 0, unit: 'GB' }, cc: ['US', 'DE'] },
    { uuid: '44444444-4444-4444-8444-444444444444', username: 'pp-unl1', unlimited: true, status: 'active', is_enabled: true, expires_at: day(60) + 'T10:00:00.000000Z', pw: 'unlgeheim' }];
  st.ips = [PORT.http, PORT.http + 2, PORT.http + 3].map((p, i) => ({ ip: st.host, country: 'US', city: i ? null : 'New York', port: p, http_port: p, socks5_port: PORT.socks5, username: 'pp-isp1', password: 'ispgeheim' }));
}
/** Zugang pruefen: Benutzer eines aktiven Tarifs, mit oder ohne Sitzung */
const darf = c => { const i = c.indexOf(':'), u = c.slice(0, i), m = /^(pp-[a-z0-9]+?)(?:-country-[a-z]{2})?(?:-session-\d{6}-ttl-\d+)?$/.exec(u), p = m && st.plans.find(q => (q.name || q.username) === m[1]); return !!p && p.status === 'active' && c.slice(i + 1) === p.pw; };
function api(q, r) {
  const u = new URL(q.url, 'http://x'), path = u.pathname.replace('/api/user', ''); let b = '';
  const out = (code, o) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  const no = (code, c, message, details) => out(code, { success: false, error: { code: c, message, details: details || {} } });
  q.on('data', d => b += d).on('end', () => {
    st.calls.push(q.method + ' ' + path + u.search);
    if (q.headers['x-api-key'] !== st.key) return no(401, q.headers['x-api-key'] ? 'INVALID_API_KEY' : 'API_KEY_MISSING', 'Unauthorized');
    if (st.kaputt === '500') return no(500, 'INTERNAL_ERROR', 'Server error');
    if (q.method === 'GET' && path === '/plans') {
      const inc = (u.searchParams.get('include') || '').split(','), f = p => { const o = { uuid: p.uuid, status: p.status, expires_at: p.expires_at, created_at: day(-10) + 'T10:00:00.000000Z', updated_at: day(-1) + 'T10:00:00.000000Z' };
        if (p.unlimited) Object.assign(o, { username: p.username, is_enabled: p.is_enabled, mbps_limit: 200, bandwidth_limit: 0, threads_limit: 0, bandwidth_used: 1234567, duration_days: 30, last_active_at: null, location: { id: 1, name: 'New York', country_code: 'US' }, server: { id: 7, hostname: st.host }, plan: { id: 3, name: '200 Mbps' }, settings: { blocked_domains: [], authorized_ips: [], port_config_http: [{ start_port: PORT.http, end_port: PORT.http + 3 }], port_config_socks5: [{ start_port: PORT.socks5, end_port: PORT.socks5 }] } });
        else { Object.assign(o, { name: p.name, type: p.type }); if (p.proxy_type) o.proxy_type = p.proxy_type; }
        if (inc.includes('credentials')) o.credentials = { username: p.name || p.username, password: p.pw };
        if (inc.includes('traffic')) o.traffic = p.traffic || null;
        if (inc.includes('subscription')) o.subscription = p.subscription || null;
        return o; };
      const a = st.plans.filter(p => !p.unlimited), z = st.plans.filter(p => p.unlimited);
      return out(200, { success: true, data: { sub_users: a.map(f), unlimited_accounts: z.map(f), meta: { total_sub_users: a.length, total_unlimited: z.length, total: st.plans.length } } });
    }
    const m = /^\/proxies\/ip-list\/([\w-]+)$/.exec(path);
    if (q.method === 'GET' && m) {
      const p = st.plans.find(x => x.uuid === m[1]); if (!p) return no(404, 'NOT_FOUND', 'Sub-user not found'); if (!/^(isp|datacenter)$/.test(p.type)) return no(400, 'BAD_REQUEST', 'IP list only available for datacenter/ISP proxies');
      if (p.proxy_type === 'dedicated') return out(200, { success: true, data: { ip_list: st.ips, total_ips: st.ips.length } });
      return out(200, { success: true, data: { ip_list: [{ country: 'US', city: 'New York', ips: ['45.67.89.10', '45.67.89.11'] }], total_ips: 2 } });
    }
    if (q.method === 'POST' && path === '/proxies/generate') {
      if (++st.gen && st.limit && st.gen > st.limit) return no(429, 'RATE_LIMITED', 'Too many requests', { retry_after: 30 });
      let j = {}; try { j = JSON.parse(b); } catch (e) {} const p = st.plans.find(x => x.uuid === j.sub_user_uuid && !x.unlimited);
      if (!p || p.status !== 'active') return no(404, 'NOT_FOUND', 'Sub-user not found'); if (st.kaputt === p.type) return no(500, 'INTERNAL_ERROR', 'Server error');
      if (!['{ip}:{port}:{user}:{pass}', '{user}:{pass}@{ip}:{port}', '{ip}:{port}'].includes(j.format) || !(j.quantity >= 1 && j.quantity <= 10000)) return no(422, 'VALIDATION_ERROR', 'The format field is invalid.');
      if (p.cc && j.country && !p.cc.includes(j.country)) return no(422, 'VALIDATION_ERROR', 'The selected country is not available for this plan.');
      if (j.session_type === 'sticky' && j.session_duration > (p.max || 43200)) return no(422, 'VALIDATION_ERROR', 'The session duration field must not be greater than ' + p.max + '.');
      const l = Array.from({ length: j.quantity }, () => `${st.host}:${PORT[j.protocol || 'http']}:${p.name}${j.country ? '-country-' + j.country.toLowerCase() : ''}${j.session_type === 'sticky' ? '-session-' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0') + '-ttl-' + (j.session_duration || 10) * 60 : ''}:${p.pw}`);
      return out(200, { success: true, data: { proxies: l } });
    }
    no(404, 'NOT_FOUND', 'Not found');
  });
}
// ---------- Muster-Anbieter mit Anmeldung: Tabelle mit verdeckten Passwoertern, nachgeladene Daten, zwei Seiten, Herunterladen
const mu = { sid: '', zahl: 0, liste: [], cookies: [], art: 'js', langsam: 0 };
const kopf = t => `<!doctype html><html><head><meta name=viewport content="width=device-width"><title>${t}</title><style>body{font:16px sans-serif;margin:16px}td,th{padding:6px;border-bottom:1px solid #ccc;text-align:left}a,button{display:inline-block;padding:10px;margin:4px 0}</style></head><body>`;
function seite(q, r) {
  const u = new URL(q.url, 'http://x'), p = u.pathname, da = mu.sid && String(q.headers.cookie || '').includes('sid=' + mu.sid); let b = ''; mu.cookies.push([p, q.headers.cookie || '', String(q.socket.remoteAddress).replace('::ffff:', '')]);
  const html = (t, h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "script-src 'nonce-a'; object-src 'none'" }); r.end(kopf(t) + h); }, weg = w => { r.writeHead(302, { Location: w }); r.end(); };
  q.on('data', d => b += d).on('end', () => {
    if (p === '/login' && q.method === 'POST') { const f = new URLSearchParams(b); if (f.get('email') === 'fuchs@example.de' && f.get('pw') === 'KONTOPASSWORT') { mu.sid = 's' + (++mu.zahl) + Math.random().toString(36).slice(2); r.writeHead(302, { Location: '/konto', 'Set-Cookie': `sid=${mu.sid}; Path=/; HttpOnly` }); return r.end(); } return weg('/login?falsch=1'); }
    if (p === '/login') return html('Anmelden', `<h1>Anmelden</h1>${u.searchParams.get('falsch') ? '<p id=f>Falsch</p>' : ''}<form method=post action=/login><p><input name=email type=email placeholder=E-Mail></p><p><input name=pw type=password placeholder=Passwort></p><p><button>Login</button></p></form><p>Beispiel: 1.2.3.4:8080</p>`);
    if (!da) return p.startsWith('/api/') ? (r.writeHead(401), r.end()) : weg('/login');
    if (p === '/api/liste' && mu.langsam) { const n = mu.langsam; mu.langsam = 0; return setTimeout(() => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('[]'); }, n); }
    if (p === '/api/liste') { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JSON.stringify({ total: mu.liste.length, items: mu.liste.map((x, i) => ({ id: i, host: x.host, port: x.port, login: x.user, password: x.pass, expires_at: day(30) + ' 12:00:00', status: 'active' })) })); }
    if (p === '/export') { r.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="proxies.txt"' }); return r.end(mu.liste.map(x => [x.host, x.port, x.user, x.pass].join(':')).join('\n') + '\n'); }
    if (p === '/proxys' && mu.art === 'js') return html('Meine Proxys', `<h1>Meine Proxys</h1><div id=o>lädt …</div><script nonce=a>fetch('/api/liste').then(r=>r.json()).then(j=>{o.innerHTML='<table><tr><th>IP</th><th>Port</th><th>Login</th><th>Passwort</th></tr>'+j.items.map(x=>'<tr><td>'+x.host+'</td><td>'+x.port+'</td><td>'+x.login+'</td><td>••••••</td></tr>').join('')+'</table>'})</script>`);
    if (p === '/proxys') { const s = +u.searchParams.get('s') || 1, l = mu.liste.slice((s - 1) * 2, s * 2), zu = mu.art === 'zu'; return html('Meine Proxys', `<h1>Meine Proxys</h1><table><tr><th>Host</th><th>Port</th><th>Username</th><th>Password</th></tr>${l.map(x => `<tr><td>${x.host}</td><td>${x.port}</td><td>${x.user}</td><td>${zu ? '••••••' : x.pass}</td></tr>`).join('')}</table><p><a id=vor href="/proxys?s=${s + 1}">Weiter</a> <a id=exp href="/export">Export</a></p>`); }
    if (p === '/leer') return html('Leer', '<h1>Keine Proxys</h1>');
    return html('Konto', '<h1>Hallo fuchs</h1><p>Deine IP: 84.133.12.5</p><p><a id=zu href="/proxys">Meine Proxys</a></p>');
  });
}
let da = false;
async function start(host) {
  st.host = host || '127.0.0.1'; reset(); if (da) return; da = true;
  await W.listen(http.createServer((q, r) => { if (q.url.startsWith('/api/user/')) return api(q, r); seite(q, r); }), PORT.seite);
  for (const p of [PORT.http, PORT.http + 2, PORT.http + 3, PORT.http + 4]) await W.listen(W.httpProxy({ auth: darf }), p);
  await W.listen(W.socks5({ auth: darf }), PORT.socks5);
}
module.exports = { start, reset, st, mu, KEY, PORT, day, base: () => `http://${st.host === '127.0.0.1' ? 'localhost' : st.host}:${PORT.seite}` };
