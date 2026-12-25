// Wird vom GitHub-Workflow nach "npx cap add android" ausgefuehrt.
// Kopiert die Java-Dateien ins Android-Projekt, traegt Berechtigungen ein,
// setzt Signierschluessel, Version und Fuchs-Icon.
const fs = require('fs');
const path = require('path');

function findFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = findFile(p, name); if (r) return r; }
    else if (e.name === name) return p;
  }
  return null;
}
function fail(m) { console.error('FEHLER: ' + m); process.exit(1); }

const javaRoot = path.join('android', 'app', 'src', 'main', 'java');
const generated = findFile(javaRoot, 'MainActivity.java');
if (!generated) fail('MainActivity.java im Android-Projekt nicht gefunden');
const dir = path.dirname(generated);
const pkg = (fs.readFileSync(generated, 'utf8').match(/^\s*package\s+([\w.]+)\s*;/m) || [])[1];
if (!pkg) fail('Paketname nicht lesbar');
console.log('Android-Paket: ' + pkg);

for (const f of ['MainActivity.java', 'ProxyPlugin.java', 'ProxyCore.java', 'ProxyRunner.java', 'TestService.java', 'ProxyWorker.java', 'ExpiryWorker.java', 'LocalRelay.java', 'SecretBox.java', 'SiteBrowser.java', 'UpdatePlugin.java', 'OldCerts.java']) {
  const src = fs.readFileSync(f, 'utf8').replace(/^\s*package\s+[\w.]+\s*;/m, 'package ' + pkg + ';');
  fs.writeFileSync(path.join(dir, f), src);
  console.log('kopiert: ' + f);
}

// ---- Manifest ----
const manifest = path.join('android', 'app', 'src', 'main', 'AndroidManifest.xml');
let xml = fs.readFileSync(manifest, 'utf8');
const perms = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  // Test laeuft bei ausgeschaltetem Bildschirm weiter
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />'
];
const missing = perms.filter(p => !xml.includes(p.match(/android:name="[^"]+"/)[0]));
if (missing.length) xml = xml.replace('</manifest>', missing.map(p => '    ' + p + '\n').join('') + '</manifest>');
if (!xml.includes('foxupdate')) {
  xml = xml.replace('</application>',
    '    <provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.foxupdate" android:exported="false" android:grantUriPermissions="true">\n' +
    '        <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/fox_paths" />\n' +
    '    </provider>\n    </application>');
  console.log('Dateifreigabe eingetragen');
}
if (!xml.includes('.TestService"')) {
  xml = xml.replace('</application>', '    <service android:name="' + pkg + '.TestService" android:exported="false" android:foregroundServiceType="dataSync" />\n    </application>');
  console.log('Test-Dienst eingetragen');
}
// Teilen-Ziel: Text oder .txt-Datei "an Fox Proxy teilen"
if (!xml.includes('android.intent.action.SEND')) {
  const filters =
    '        <intent-filter>\n' +
    '            <action android:name="android.intent.action.SEND" />\n' +
    '            <category android:name="android.intent.category.DEFAULT" />\n' +
    '            <data android:mimeType="text/*" />\n' +
    '        </intent-filter>\n' +
    '        <intent-filter>\n' +
    '            <action android:name="android.intent.action.VIEW" />\n' +
    '            <category android:name="android.intent.category.DEFAULT" />\n' +
    '            <data android:scheme="content" android:mimeType="text/plain" />\n' +
    '        </intent-filter>\n';
  const i = xml.indexOf('</activity>');
  if (i < 0) fail('</activity> im Manifest nicht gefunden');
  xml = xml.slice(0, i) + filters + '        ' + xml.slice(i);
  console.log('Teilen-Ziel eingetragen');
}
// Anmeldungen bei Anbietern gehoeren nicht in die Google-Sicherung. Fuers neue Handy gibt es die eigene Sicherung in der App
xml = /android:allowBackup="[^"]*"/.test(xml) ? xml.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"') : xml.replace('<application', '<application\n        android:allowBackup="false"');
if (!xml.includes('usesCleartextTraffic')) xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
if (!xml.includes('requestLegacyExternalStorage')) xml = xml.replace('<application', '<application\n        android:requestLegacyExternalStorage="true"');
fs.writeFileSync(manifest, xml);

const res = path.join('android', 'app', 'src', 'main', 'res');
fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
fs.writeFileSync(path.join(res, 'xml', 'fox_paths.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n    <cache-path name="update" path="." />\n    <external-path name="ext" path="." />\n</paths>\n');

fs.mkdirSync(path.join(res, 'raw'), { recursive: true });
fs.copyFileSync('no-rtc.js', path.join(res, 'raw', 'no_rtc.js'));
fs.copyFileSync('isrg-root-x1.pem', path.join(res, 'raw', 'isrg_root_x1.pem')); // fuer Handys vor Android 7.1.1, siehe OldCerts
// Skript fuer die Seiten der Anbieter: Finder und Mitleser in einem
fs.writeFileSync(path.join(res, 'raw', 'anbieter.js'), '(function(){' + fs.readFileSync('finder.js', 'utf8') + '\n' + fs.readFileSync('anbieter.js', 'utf8') + '})();\n');
// Einfarbiger Fuchs fuer die Statusleiste
fs.mkdirSync(path.join(res, 'drawable'), { recursive: true });
fs.writeFileSync(path.join(res, 'drawable', 'ic_fox.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="100" android:viewportHeight="100">\n' +
  '    <path android:fillColor="#FFFFFFFF" android:pathData="M12,10L38,30L62,30L88,10L93,50L50,93L7,50Z M30,47L31,54L42,52Z M70,47L58,52L69,54Z" />\n</vector>\n');

// ---- Fester Signierschluessel (sonst lehnt Android jedes Update ab) ----
const gradle = path.join('android', 'app', 'build.gradle');
let g = fs.readFileSync(gradle, 'utf8');
fs.writeFileSync(path.join('android', 'app', 'fox-debug.keystore'),
  Buffer.from(fs.readFileSync('fox-debug.keystore.b64', 'utf8').replace(/\s+/g, ''), 'base64'));
if (!g.includes('fox-debug.keystore')) {
  const block =
    'android {\n' +
    '    signingConfigs {\n' +
    '        debug {\n' +
    "            storeFile file('fox-debug.keystore')\n" +
    "            storePassword 'android'\n" +
    "            keyAlias 'androiddebugkey'\n" +
    "            keyPassword 'android'\n" +
    '        }\n' +
    '    }\n';
  const g2 = g.replace(/^android\s*\{\s*\n/m, block);
  if (g2 === g) fail('android { } in build.gradle nicht gefunden');
  g = g2;
  console.log('Signierschluessel fest eingetragen');
}
// Zusaetzliche Bibliotheken: Proxy fuer den eingebauten Browser, Hintergrund-Pruefung
const deps = ["implementation 'androidx.webkit:webkit:1.11.0'", "implementation 'androidx.work:work-runtime:2.9.1'"];
for (const d of deps) {
  if (g.includes(d)) continue;
  const g2 = g.replace(/^dependencies\s*\{\s*\n/m, m => m + '    ' + d + '\n');
  if (g2 === g) fail('dependencies { } in build.gradle nicht gefunden');
  g = g2;
  console.log('Abhaengigkeit: ' + d);
}
const bn = process.env.BUILD_NUMBER;
if (bn) {
  const g2 = g.replace(/versionCode\s+\d+/, 'versionCode ' + bn).replace(/versionName\s+"[^"]*"/, 'versionName "1.' + bn + '"');
  if (g2 === g) fail('versionCode in build.gradle nicht gefunden');
  g = g2;
  console.log('Version: ' + bn);
}
fs.writeFileSync(gradle, g);

// ---- Fuchs-Icon ----
if (!fs.existsSync('icons')) fail('Ordner "icons" fehlt (make-icons.py)');
for (const d of fs.readdirSync('icons', { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const to = path.join(res, d.name);
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(path.join('icons', d.name))) fs.copyFileSync(path.join('icons', d.name, f), path.join(to, f));
}
fs.mkdirSync(path.join(res, 'values'), { recursive: true });
fs.writeFileSync(path.join(res, 'values', 'fox_colors.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="fox_icon_bg">#111114</color>\n</resources>\n');
const adaptive =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '    <background android:drawable="@color/fox_icon_bg"/>\n' +
  '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n' +
  '</adaptive-icon>\n';
fs.mkdirSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true });
fs.writeFileSync(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptive);
fs.writeFileSync(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptive);
console.log('OK: Fox Proxy eingerichtet');
