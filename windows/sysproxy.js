'use strict';
// Windows-Proxy (Internetoptionen) setzen und den alten Zustand sicher zuruecksetzen.
const { execFileSync, execFile } = require('child_process');
const fs = require('fs');
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const NAMES = ['ProxyEnable', 'ProxyServer', 'ProxyOverride', 'AutoConfigURL'];
const BYPASS = 'localhost;127.*;10.*;192.168.*;' + Array.from({ length: 16 }, (_, i) => '172.' + (16 + i) + '.*').join(';') + ';<local>';

function reg(args) { return execFileSync('reg.exe', args, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
function get(name) {
  try {
    const m = new RegExp(name + '\\s+(REG_\\w+)\\s*(.*)').exec(reg(['query', KEY, '/v', name]));
    return m ? { type: m[1], data: m[1] === 'REG_DWORD' ? String(parseInt(m[2], 16)) : m[2].trim() } : null;
  } catch (e) { return null; }
}
function put(name, v) {
  if (v) reg(['add', KEY, '/v', name, '/t', v.type, '/d', v.data, '/f']);
  else { try { reg(['delete', KEY, '/v', name, '/f']); } catch (e) {} }
}
function refresh() { // laufenden Programmen Bescheid sagen
  const ps = "$t=Add-Type -PassThru -Name W -Namespace F -MemberDefinition '[DllImport(\"wininet.dll\")] public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l);';" +
    '[void]$t::InternetSetOption(0,39,0,0);[void]$t::InternetSetOption(0,37,0,0)';
  // -EncodedCommand umgeht Probleme mit Anfuehrungszeichen
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true }, () => {});
}
function read() { const o = {}; for (const n of NAMES) o[n] = get(n); return o; }
function set(port, file) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ old: read() }));
  const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.server = '127.0.0.1:' + port;
  fs.writeFileSync(file, JSON.stringify(j));
  put('ProxyServer', { type: 'REG_SZ', data: j.server });
  put('ProxyOverride', { type: 'REG_SZ', data: BYPASS });
  put('AutoConfigURL', null);
  put('ProxyEnable', { type: 'REG_DWORD', data: '1' });
  refresh();
}
// Nur zuruecksetzen, wenn noch unser Eintrag drinsteht
function restore(file) {
  if (!fs.existsSync(file)) return false;
  let j = {}; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
  const cur = get('ProxyServer');
  if (j.old && (!j.server || (cur && cur.data === j.server))) {
    put('ProxyEnable', j.old.ProxyEnable || { type: 'REG_DWORD', data: '0' });
    for (const n of NAMES.slice(1)) put(n, j.old[n]);
    refresh();
  }
  fs.unlinkSync(file);
  return true;
}
module.exports = { set, restore, read };
