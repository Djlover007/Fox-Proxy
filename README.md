# Fox Proxy

App im Fox-Stil zum Testen von Proxys, für Android und Windows. Design by Mr.Fox.

- Proxys einfügen, aus Datei oder aus einem Link laden (HTTP, SOCKS4, SOCKS5, mit oder ohne Anmeldung)
- Typ „Auto“ erkennt HTTP, SOCKS5 und SOCKS4 selbst
- Prüft: erreichbar, Antwortzeit, Ausgangs-IP und Land, Art der IP (Rechenzentrum, Privatanschluss, Mobilfunk), Anonymität (Elite / Anonym / Durchsichtig), HTTPS, Manipulation, eigene Test-Seite
- Bis zu 100 Proxys gleichzeitig, Zeitlimit einstellbar, läuft auch bei ausgeschaltetem Bildschirm oder geschlossenem Fenster weiter
- Fällt das eigene Internet aus, wartet der Test, statt alle Proxys für tot zu halten
- Filtern, sortieren, funktionierende kopieren, als Datei speichern oder teilen
- Punktzahl von 0 bis 100, gute Gratis-Proxys automatisch sammeln und aufräumen
- Meine Anbieter: Konto bei Plain Proxies verbinden (offizielle Schnittstelle, mit API-Schlüssel), sich auf der Seite eines anderen Anbieters anmelden und die Proxys von dort übernehmen oder einen Link zur Liste eintragen. Neue Proxys kommen von selbst dazu, Ablauf und Datenvolumen stehen dabei
- Gemerkte Proxys mit Gruppen, Notizen, Ablauf-Erinnerung und Wächter im Hintergrund
- Browser über Proxy: ohne WebRTC-Leck, jede Sitzung ohne alte Cookies
- Verschlüsselter Speicher, Sicherung für Handy und PC
- Windows: Tabelle, lokale Adresse mit automatischem Wechsel, als Windows-Proxy setzen (wird auch nach einem Absturz zurückgestellt)
- App-Update direkt in der App (Einstellungen › App-Update)

APK und Windows-Installer baut GitHub Actions bei jedem Push auf `main`, sie liegen unter „Releases“.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `index.html` | Oberfläche für beide Geräte |
| `finder.js` | Erkennt Proxys in Text, Tabellen, JSON und auf Webseiten |
| `anbieter.js` | Läuft auf der Seite des Anbieters und liest mit, was dort angezeigt, nachgeladen, kopiert oder heruntergeladen wird |
| `SiteBrowser.java`, `windows/sites.js` | Fenster zum Anmelden beim Anbieter, eigene Sitzung je Anbieter, unsichtbares Nachladen |
| `ProxyCore.java`, `windows/core.js` | Prüfung eines Proxys, gleiche Logik in Java und Node |
| `ProxyRunner.java`, `windows/runner.js` | Testlauf, unabhängig von der Oberfläche |
| `ProxyWorker.java`, `windows/watcher.js` | Wächter für gemerkte Proxys |
| `TestService.java` | Android-Dienst mit Fortschritt in der Mitteilung |
| `windows/watchdog.js`, `windows/sysproxy.js` | Windows-Proxy setzen und nach einem Absturz zurückstellen |
| `UpdatePlugin.java` | Update in der App, prüft vorher Version und Signatur |
| `OldCerts.java` | Handys vor Android 7.1.1 kennen die Zertifikatsstelle nicht, mit der GitHub seine Dateien ausliefert. Nur für sie gilt zusätzlich `isrg-root-x1.pem` |
| `update-info.js` | Schreibt `update-android.json` und `update-windows.json` ans Release. Daraus erfährt die App von einer neuen Version, auch wenn die Schnittstelle von GitHub ihr Limit von 60 Abfragen pro Stunde und Internet-Adresse erreicht hat (z. B. mit VPN) |
| `signing/fox-sign.sh` | Signiert die APK mit dem geheimen Schlüssel |

## Signatur der APK

Der erste Signierschlüssel (`fox-debug.keystore.b64`) liegt offen im Repo. Deshalb trägt die APK seit Version 13 einen geheimen Schlüssel, der nur als GitHub-Secret `FOX_SIGN` hinterlegt ist. Der alte beglaubigt den neuen, darum klappt das Update ohne Neuinstallation. Ab Android 9 nimmt das Handy danach nur noch Updates mit dem geheimen Schlüssel an, für ältere Handys gilt weiter der alte.

Das Update in der App versteht den Wechsel ab Version 12. Wer noch eine ältere Version hat, lädt die APK unter „Releases“ und installiert sie darüber, ohne die App zu löschen.

Fehlt das Secret, bricht der Bau ab (`signing/aktiv`), denn ein Update nur mit dem alten Schlüssel nähme kein Handy mehr an. Der Fingerabdruck des neuen Zertifikats steht in `signing/fingerabdruck.txt`, damit nicht aus Versehen der Schlüssel einer anderen App benutzt wird. Schlüssel gehören nie ins Repo.

## Testen

`node test/kern.js` prüft die Windows-Technik gegen eine kleine Testwelt (`test/welt.js`), `node test/kern.js java` dieselben Fälle mit der Android-Technik, `node test/finder.js` das Erkennen von Listen, `node test/seiten.js` das Lesen von Webseiten in Chrome. `node test/desktop.js`, `node test/plain.js` (nachgebaute Schnittstelle von Plain Proxies) `node test/konto.js` (Muster-Seite mit Anmeldung) und `node test/update.js` (Update-Suche gegen ein nachgebautes GitHub) bedienen die Windows-App. Ein Push auf den Zweig `test` startet alles auf echtem Windows und auf Android-Emulatoren, ohne ein Release zu veröffentlichen.
