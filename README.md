# Einladungs-Kit (QR-Code → Webseite → Zu-/Absage → Dashboard & Excel)

> **Zwei Varianten:** Dieser Ordner enthält die Python/Flask-Version (eigener Server).
> Im Ordner [`firebase/`](firebase/README.md) liegt dieselbe App **ohne eigenen Server** auf
> Firebase (Hosting + Firestore). Dort genügt zum Veröffentlichen `firebase deploy`. **Empfohlen.**

Eine wiederverwendbare Vorlage für Einladungen aller Art. **Der Code bleibt immer gleich**,
pro Anlass änderst du nur:

| Was | Wo |
|---|---|
| Anlass, Titel, Datum, Ort, Beschreibung, Bild | `config/event.json` → `event` |
| Design (Farben, Schriften) | `config/event.json` → `theme` (+ optional `colors`) bzw. `themes/*.css` |
| Alle Texte/Beschriftungen (auch Du/Sie) | `config/event.json` → `texts` |
| Anmeldeschluss, max. Personen, Zusatzfragen | `config/event.json` → `rsvp` |

Fertige Beispiele: `config/beispiele/hochzeit.json`, `geburtstag.json`, `firmenfeier.json`.

## Ablauf

1. **Gästeliste** anlegen (im Dashboard oder als CSV importieren) → jeder Gast bekommt einen
   persönlichen Link `…/i/<code>` und einen eigenen QR-Code.
2. **QR-Codes** drucken (Dashboard → *QR-Druckbogen*) oder als PNG exportieren und in deine
   eigene Karte (Canva, Word, Druckerei) einsetzen.
3. Gäste scannen → sehen die Einladung → **sagen zu oder ab** (inkl. Personenanzahl,
   Unverträglichkeiten, Nachricht). Antworten lassen sich bis zum Anmeldeschluss ändern.
4. **Dashboard** `/admin`: Zusagen, Absagen, offene Antworten, Personenzahl, Rücklaufquote,
   Suche/Filter – plus **Excel-Export** (Übersicht mit Diagramm + Gästeliste) und CSV.

Zwei Einladungsarten (kombinierbar):
- **Persönlich** – ein QR-Code pro Gast, der Name ist schon bekannt. Ideal für Hochzeit oder Firmenfeier.
- **Allgemein** – ein QR-Code für alle (`/`), der Gast trägt seinen Namen selbst ein (`rsvp.open_invitation: true`).
  Ideal für Aushänge, Gruppen-Chats, Vereinsfeste.

## Lokal starten

```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
flask --app app run --debug
```

- Einladung: http://localhost:5000
- Dashboard: http://localhost:5000/admin (Passwort aus `admin_password` bzw. Umgebungsvariable `ADMIN_PASSWORD`)

## Nützliche Befehle

```bash
flask --app app import-guests config/gaeste-beispiel.csv   # Gästeliste importieren
flask --app app list-links                                 # alle persönlichen Links
flask --app app export-qr qr-codes                         # alle QR-Codes als PNG
```

Anderen Anlass verwenden, ohne `event.json` zu überschreiben (eigene Datenbank pro Event):

```bash
EVENT_CONFIG=config/beispiele/hochzeit.json DATABASE=data/hochzeit.db flask --app app run
```

## Neues Event in 5 Minuten

1. `config/event.json` anpassen (oder ein Beispiel kopieren).
2. `theme` wählen: `elegant`, `modern`, `party` – oder eine eigene Datei `themes/meinthema.css`
   anlegen (nur CSS-Variablen überschreiben, siehe vorhandene Themes).
3. Schnelle Farbänderung ohne eigenes Theme: `"colors": {"accent": "#0a7d5a"}`.
4. Optional ein Titelbild: Datei nach `static/` legen und `"image": "/static/bild.jpg"` setzen.
5. **Vor dem Drucken** `base_url` auf die öffentliche Adresse setzen (z.B. `https://einladung.example.de`),
   damit die QR-Codes dorthin zeigen.

## Online stellen

Die QR-Codes funktionieren nur, wenn die Seite öffentlich erreichbar ist. Einfache Optionen:

- **PythonAnywhere** (kostenloser Einstieg, ideal für Flask): Dateien hochladen, Web-App auf `app.py` zeigen lassen.
- **Render / Railway / Fly.io**: mit dem beiliegenden `Dockerfile` deployen. Wichtig: ein
  persistentes Volume für `/app/data` anlegen, sonst gehen Antworten bei einem Neustart verloren.
- **Eigener Server / Raspberry Pi**:
  `docker build -t einladung . && docker run -p 8000:8000 -v $PWD/data:/app/data -e ADMIN_PASSWORD=… einladung`

Online immer `ADMIN_PASSWORD` und `SECRET_KEY` als Umgebungsvariablen setzen.

## Aufbau

```
app.py                  gesamte Logik (Routen, Datenbank, QR, Excel-Export, CLI)
config/event.json       ← pro Anlass anpassen
config/beispiele/       Beispiel-Konfigurationen
config/gaeste-beispiel.csv  Vorlage für die Gästeliste
themes/*.css            Designs (nur CSS-Variablen)
static/base.css         Layout (normalerweise nicht anfassen)
templates/              HTML-Seiten (Einladung, Danke, Dashboard, QR-Bogen)
data/rsvp.db            SQLite-Datenbank (wird automatisch angelegt)
```

## Ideen zum Ausbauen

- E-Mail-Versand der Einladungen / Erinnerungen an „offen“ (z.B. per SMTP)
- Weitere Fragen (Menüwahl, Übernachtung, Shuttle) → Spalte in der `guests`-Tabelle + Formularfeld + Export
- Mehrere Events in einer Installation (Tabelle `events`, Event-ID in der URL)
- Kalendereintrag (.ics) auf der Danke-Seite
- Live-Anbindung an Google Sheets statt Excel-Export
