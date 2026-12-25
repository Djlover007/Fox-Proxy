# Fox Proxy

App im Fox-Stil zum Testen von Proxys, für Android und Windows. Design by Mr.Fox.

- Proxys einfügen, aus Datei oder aus einem Link laden (HTTP, SOCKS4, SOCKS5, mit oder ohne Anmeldung)
- Typ „Auto“ erkennt HTTP, SOCKS5 und SOCKS4 selbst
- Prüft: erreichbar, Antwortzeit, Ausgangs-IP und Land, Art der IP (Rechenzentrum, Privatanschluss, Mobilfunk), Anonymität (Elite / Anonym / Durchsichtig), HTTPS, Manipulation, eigene Test-Seite
- Bis zu 100 Proxys gleichzeitig, Zeitlimit einstellbar, läuft auch bei ausgeschaltetem Bildschirm oder geschlossenem Fenster weiter
- Fällt das eigene Internet aus, wartet der Test, statt alle Proxys für tot zu halten
- Filtern, sortieren, funktionierende kopieren, als Datei speichern oder teilen
- Punktzahl von 0 bis 100, gute Gratis-Proxys automatisch sammeln und aufräumen
- Meine Anbieter: Konto bei Plain Proxies verbinden (offizielle Schnittstelle, mit API-Schlüssel) oder Link zur Liste eintragen. Neue Proxys kommen von selbst dazu, Ablauf und Datenvolumen stehen dabei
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
| `finder.js` | Erkennt Proxys in Text, Tabellen und JSON |
| `ProxyCore.java`, `windows/core.js` | Prüfung eines Proxys, gleiche Logik in Java und Node |
| `ProxyRunner.java`, `windows/runner.js` | Testlauf, unabhängig von der Oberfläche |
| `ProxyWorker.java`, `windows/watcher.js` | Wächter für gemerkte Proxys |
| `TestService.java` | Android-Dienst mit Fortschritt in der Mitteilung |
| `windows/watchdog.js`, `windows/sysproxy.js` | Windows-Proxy setzen und nach einem Absturz zurückstellen |

## Testen

`node test/kern.js` prüft die Windows-Technik gegen eine kleine Testwelt (`test/welt.js`), `node test/kern.js java` dieselben Fälle mit der Android-Technik, `node test/finder.js` das Erkennen von Listen, `node test/desktop.js` und `node test/plain.js` bedienen die Windows-App (die zweite gegen eine nachgebaute Schnittstelle von Plain Proxies). Ein Push auf den Zweig `test` startet alles auf echtem Windows und auf Android-Emulatoren, ohne ein Release zu veröffentlichen.
