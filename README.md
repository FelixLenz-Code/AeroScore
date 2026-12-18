<img src="public/icon-512.png" alt="" width="96" align="right">

# AeroScore

Wettbewerbssoftware für Modellflugvereine. Teilnehmer verwalten, am Platz per Handy werten, die Rangliste live auf Beamer und Besucherhandys zeigen.

![Rangliste](Screenshots/Rangliste.png)

## Installieren und aktualisieren

Derselbe Befehl installiert AeroScore und bringt es später auf den neuesten Stand:

```bash
curl -fsSL https://raw.githubusercontent.com/FelixLenz-Code/AeroScore/main/install.sh | sudo bash
```

Voraussetzung ist ein Linux-Rechner mit systemd, zum Beispiel Debian, Ubuntu, Raspberry Pi OS oder Fedora (x86-64 oder ARM). Am Ende zeigt der Installer die Adresse und einen Einrichtungscode. Damit legst du im Browser das Administratorkonto an oder spielst ein Backup ein.

Geladen wird immer die neueste [veröffentlichte Version](https://github.com/FelixLenz-Code/AeroScore/releases), die alle automatischen Tests bestanden hat. Gibt es eine neue Version, sieht der Administrator nach dem Anmelden einen Hinweis. Bei einem Update werden die Daten vorher gesichert und die neue Fassung erst mit einer Kopie davon getestet. Antwortet sie nicht, läuft die alte weiter. Während des Umschaltens ist AeroScore einige Sekunden nicht erreichbar.

Anderer Port bei der Erstinstallation:

```bash
curl -fsSL https://raw.githubusercontent.com/FelixLenz-Code/AeroScore/main/install.sh | sudo AEROSCORE_PORT=8080 bash
```

| Ort | Inhalt |
|---|---|
| `/opt/aeroscore` | Programm mit eigenem Node.js, Datensicherungen der letzten fünf Updates in `backups` |
| `/var/lib/aeroscore/data` | Alle Daten |
| `/etc/aeroscore.env` | Einstellungen |

```bash
sudo systemctl status aeroscore       # läuft der Dienst?
sudo journalctl -u aeroscore -f       # Protokoll mitlesen
```

Entfernen: `sudo systemctl disable --now aeroscore`, danach `/opt/aeroscore`, `/etc/aeroscore.env` und `/etc/systemd/system/aeroscore.service` löschen. Die Daten unter `/var/lib/aeroscore` bleiben, bis du sie selbst löschst.

## So ist AeroScore aufgebaut

Alles dreht sich um den Wettbewerb. Auf der **Startseite** stehen die eigenen und die geteilten Wettbewerbe, ein Klick öffnet einen davon mit fünf Reitern:

| Reiter | Inhalt |
|---|---|
| Übersicht | Was gerade ansteht, alle Ausdrucke, Zugänge für Besucher, Helfer und Beamer, letzte Änderungen |
| Wertung | Ergebnisse eintragen |
| Teilnehmer | Piloten, Startnummern, Import und Export |
| Rangliste | Gesamt-, Jugend- und Vereinswertung |
| Einstellungen | Disziplinen, Regeln, Freigabe für andere Benutzer |

![Übersicht](Screenshots/Uebersicht.png)

Benutzer, Backups und Protokoll liegen getrennt davon unter **Verwaltung** und sind dem Administrator vorbehalten. Wettbewerbe leiten kann er mit demselben Konto.

| Wer | Zugang | Darf |
|---|---|---|
| Administrator | Konto | Alles wie ein Benutzer, dazu die Verwaltung |
| Benutzer | Konto | Eigene Wettbewerbe leiten, geteilte bearbeiten |
| Helfer | QR-Code und Name | In einem Wettbewerb werten |
| Beamer | Link | Rangliste und Siegerehrung zeigen |
| Besucher | QR-Code oder Code vom Aushang | Rangliste ansehen |

Jeder sieht nur Wettbewerbe, die ihm gehören oder mit ihm geteilt sind, auch der Administrator.

Neue Wettbewerbe sind mit einem automatisch vergebenen Code geschützt. Besucher finden sie auf der Startseite und öffnen sie mit dem Code vom Aushang, wer den QR-Code scannt, muss nichts eintippen. Macht man einen Wettbewerb öffentlich, sehen Besucher nur Vorname und Initial, zum Beispiel „Tim B.“. Bei gleichen Kürzeln kommen weitere Buchstaben oder die Startnummer dazu.

## Disziplinen und Punkte

- **Präzisionslandung.** Volle Zeitpunkte gibt es genau beim Zeitlimit, jede Abweichung kostet. Dazu kommen Punkte für den Abstand zum Flatterband.
- **Limbo.** Es zählt die niedrigste geschaffte Höhe. Höhen und Punkte sind frei wählbar.
- **Ballonstechen.** Je weniger Versuche, desto mehr Punkte.
- **Glücksrad.** Der gedrehte Wert multipliziert die Summe der anderen Disziplinen.
- **Freundschaftsfliegen.** Vereinswettbewerb mit Le-Mans-Start, Loopings, Ballon, Zeit und Glücksrad. Muss in den Einstellungen freigeschaltet werden.

Eine Außenlandung wird als Durchgang **ohne Wertung** mit 0 Punkten eingetragen. Scheidet ein Pilot ganz aus, markiert man ihn bei den Teilnehmern als ausgeschieden, dann hält er den Abschluss nicht auf.

Der schlechteste Durchgang lässt sich je Disziplin streichen. Das gilt, sobald ein Pilot alle Durchgänge geflogen hat, und nur bei mehr als einem Durchgang. Bei Gleichstand teilen sich Piloten den Rang. Die Vereinswertung rechnet wahlweise mit Summe oder Mittelwert.

![Wertung eintragen](Screenshots/Wertung.png)

Mehrere Geräte können gleichzeitig werten. Trägt ein anderes Gerät denselben Durchgang ein, fragt die App nach. Jede Änderung steht mit Zeit und Benutzer im **Änderungsprotokoll** (Übersicht, „Letzte Änderungen“) und lässt sich dort zurücknehmen, solange sie nicht durch eine spätere überholt ist.

**Helfer** brauchen kein Konto: In der Übersicht unter „Zugänge“ gibt es einen QR-Code. Wer ihn scannt und seinen Namen eingibt, kann in diesem einen Wettbewerb werten. Der Zugang lässt sich jederzeit beenden.

**Ausdrucke** liegen alle in der Übersicht: Startliste, QR-Aushang, Rangliste und Urkunden, dazu Aufkleber mit Startnummer und Name (mit Vorschau für gängige A4-Bögen, Standard 70 × 36 mm) und Wertungsbögen mit Punktetabellen und Rechenblättern, falls Strom oder Technik ausfallen.

## Auf Beamer und Handy

Der Rechner am Beamer braucht keine Anmeldung: „Anderen Rechner verbinden“ in der Übersicht liefert einen Link dafür. Die Vollbildansicht zeigt Rangliste, Startreihenfolge und einen QR-Code für Besucher. Ist der Wettbewerb beendet, folgt die Siegerehrung mit Musik. Im Spannungsmodus bleibt die Rangliste im letzten Durchgang verdeckt. Besucher bekommen die Ergebnisse dann auch nicht vom Server geschickt, bis der letzte Pilot geflogen ist.

![Vollbild](Screenshots/Vollbild.png)

<img src="Screenshots/Handy.png" alt="Rangliste auf dem Handy" width="260"> <img src="Screenshots/Besucher.png" alt="Besucherseite" width="260">

## Videos

> **Hinweis:** Die Videos zeigen noch die alte Oberfläche der Version 1. Der Ablauf ist weitgehend gleich geblieben, das Aussehen hat sich mit Version 2 geändert.

**AeroScore im Überblick**

[![AeroScore im Überblick, Video auf YouTube ansehen](https://img.youtube.com/vi/Wp0oGc_fj10/maxresdefault.jpg)](https://www.youtube.com/watch?v=Wp0oGc_fj10)

**Freundschaftsfliegen**

[![Freundschaftsfliegen, Video auf YouTube ansehen](https://img.youtube.com/vi/AMAwJOGiyzg/maxresdefault.jpg)](https://www.youtube.com/watch?v=AMAwJOGiyzg)

## Ohne Verbindung

Fällt am Platz das Netz aus, speichert die geöffnete App Teilnehmer und Wertungen auf dem Gerät und überträgt sie, sobald der Server wieder erreichbar ist. Damit sich die App auch ohne Verbindung neu öffnen lässt, muss sie über HTTPS laufen und einmal mit Verbindung geöffnet worden sein. Über eine reine HTTP-Adresse erlauben Browser das nicht.

## Eigene Domain und HTTPS

Ist AeroScore aus dem Internet erreichbar, gehört ein Reverse Proxy mit HTTPS davor. Beispiel für nginx auf demselben Rechner:

```nginx
server {
    listen 80;
    server_name aeroscore.example.org;
    client_max_body_size 100m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

Das Zertifikat richtet `sudo certbot --nginx -d aeroscore.example.org` ein. Setze außerdem `HOST=127.0.0.1` in `/etc/aeroscore.env`, damit AeroScore nur noch über nginx erreichbar ist.

Läuft der Proxy auf einem anderen Rechner oder in Docker, zum Beispiel Nginx Proxy Manager, trage seine Adresse als `TRUST_PROXY` ein. Nur dann erkennt die Anmeldesperre die echten Adressen der Besucher.

## Einstellungen

In `/etc/aeroscore.env`, danach `sudo systemctl restart aeroscore`:

| Variable | Bedeutung | Standard |
|---|---|---|
| `PORT` | Port des Servers | `3000` |
| `HOST` | Adresse, auf der der Server lauscht | `0.0.0.0` |
| `TRUST_PROXY` | IP-Adressen oder Netze vertrauter Proxys, durch Komma getrennt | `loopback` |
| `FORCE_HTTPS` | HSTS auch ohne `X-Forwarded-Proto` senden | `false` |
| `UPDATE_CHECK` | `false` schaltet den Hinweis auf neue Versionen ab. AeroScore fragt dafür bei GitHub nach, sobald ein Administrator angemeldet ist | `true` |
| `RCLONE_REMOTE` | Name des rclone-Speichers für Cloud-Backups | aus |
| `RCLONE_PATH` | Ordner im Cloud-Speicher | `aeroscore/` |
| `BACKUP_KEEP` | Anzahl der Cloud-Backups | `14` |

## Backups

Unter **Verwaltung, Backups** lädt der Administrator eine ZIP-Datei mit allen Daten herunter und spielt sie dort oder bei der Einrichtung eines neuen Servers wieder ein. Auch Backups aus Version 1 werden angenommen. Punkte werden dabei neu berechnet, einzelne alte Ergebnisse können sich durch die korrigierten Regeln ändern.

Mit [rclone](https://rclone.org/) sichert AeroScore Änderungen alle fünf Minuten in einen Cloud-Speicher:

```bash
sudo apt install rclone
sudo -u aeroscore env HOME=/var/lib/aeroscore rclone config
```

Trage danach den gewählten Namen als `RCLONE_REMOTE` in `/etc/aeroscore.env` ein und starte den Dienst neu. Die Zugangsdaten bleiben so nur für den Dienst lesbar. Zum Wiederherstellen die gewünschte ZIP-Datei aus dem Cloud-Speicher laden und einspielen.

## Entwicklung

```bash
git clone https://github.com/FelixLenz-Code/AeroScore.git
cd AeroScore
npm install
npm run dev    # http://localhost:3000, Daten in ./data
npm test
npx playwright install chromium && npm run test:browser
```

Bei jedem Push laufen Tests für Server, Oberfläche und Installer. Eine neue Version erscheint, wenn in `package.json` eine höhere Versionsnummer steht und alles besteht.

Benötigt Node.js 22 oder neuer. Der Server steht in `server.js` und `lib/`, die Oberfläche ohne Framework in `public/`. Punkte berechnet allein `public/js/scoring.js`, für Server und App gleichermaßen.

## Hinweise

Der Code entstand mit Unterstützung von Claude (Anthropic), das Logo mit Google Gemini. Fremde Bestandteile und ihre Lizenzen stehen unter [LICENSES](LICENSES/README.md).

Die Software wird ohne Gewähr bereitgestellt, die Nutzung erfolgt auf eigene Verantwortung.

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE): Vereine und Privatpersonen dürfen AeroScore kostenlos nutzen, anpassen und weitergeben. Kommerzielle Nutzung ist nicht erlaubt. Für Versionen bis einschließlich 2.1.1 gilt weiter CC BY-NC 4.0.
