# Einladungs-App – Firebase-Variante (ohne eigenen Server)

Dieselbe App wie im Hauptordner (Einladung per QR-Code → Zu-/Absage → Dashboard & Excel),
aber komplett auf **Firebase**: Die Seiten liegen auf Firebase Hosting, die Antworten in
Firestore. Es gibt keinen Server, den du betreiben musst. Veröffentlichen geht mit einem Befehl.

- Gäste brauchen **kein Konto**. Der geheime Code im Link/QR-Code ist ihre Berechtigung.
- Das Dashboard (`/admin`) öffnest du per **Google-Anmeldung**. Nur die Adressen, die in
  `firestore.rules` eingetragen sind, kommen hinein.
- Das Dashboard aktualisiert sich **live**, sobald jemand antwortet.
- Die QR-Codes zeigen automatisch auf die richtige Adresse, `base_url` muss nicht gepflegt werden.

Firebase-Projekt: `einladungen-d6990` (in `.firebaserc`)

## Einmalige Einrichtung

1. **Firebase CLI** installieren (dafür ist Node.js nötig, siehe nodejs.org):
   ```bash
   npm install -g firebase-tools
   ```
   ```bash
   firebase login
   ```
2. In der **Firebase-Konsole** (console.firebase.google.com → Projekt `einladungen-d6990`):
   - **Firestore Database** → „Datenbank erstellen“ → Produktionsmodus, Standort z.B. `europe-west3` (Frankfurt).
   - **Authentication** → „Jetzt starten“ → Anbieter **Google** aktivieren.
   - **Hosting** → „Jetzt starten“ (die Schritte dort kannst du überspringen, die Dateien sind fertig).
3. In `firestore.rules` deine Google-Adresse als Admin eintragen (Zeile mit `ADMINS hier eintragen`).
   Nimm die Adresse so, wie Google sie anzeigt. Bei alten Konten kann das `@googlemail.com` statt
   `@gmail.com` sein. Wenn die Anmeldung später abgelehnt wird, zeigt das Dashboard die verwendete
   Adresse an.

## Veröffentlichen

Im Ordner `firebase/`:

```bash
firebase deploy
```

Danach ist die App erreichbar unter:
- Einladung: `https://einladungen-d6990.web.app`
- Dashboard: `https://einladungen-d6990.web.app/admin`

**Wichtig:** Öffne nach jedem Veröffentlichen einmal das Dashboard und melde dich an. Erst dann
speichert die App Anmeldeschluss, Personenzahl usw. in der Datenbank und ist für Gäste freigeschaltet.

## Neues Event

1. `public/event.json` anpassen: Texte, Datum, Ort, `theme` (`elegant`, `modern`, `party`) und
   **eine neue `id`** (z.B. `hochzeit-2027`). Antworten werden pro `id` getrennt gespeichert, alte
   Events bleiben erhalten.
2. `firebase deploy --only hosting`
3. Dashboard öffnen → Gäste anlegen oder CSV importieren → **QR-Druckbogen** drucken oder einzelne
   QR-Codes als PNG laden (z.B. für Canva).

Eigenes Design: Datei in `public/themes/` anlegen (nur CSS-Variablen, siehe die vorhandenen)
oder schnell per `"colors": {"accent": "#0a7d5a"}` in `event.json`.

## Lokal testen (optional)

```bash
firebase emulators:start
```

Danach läuft die App unter http://localhost:5000, mit einer Test-Datenbank auf deinem Rechner.
Echte Daten werden dabei nicht berührt. Für den Test-Login am Dashboard bietet der Emulator ein
Fenster an, in dem du eine beliebige Test-Adresse eingeben kannst. Sie muss in `firestore.rules`
stehen.

## Sicherheit (was die Regeln erzwingen)

- Gäste können **nur ihre eigene** Einladung lesen und beantworten. Die Gästeliste ist nicht abrufbar.
- Ein Gast kann nur Status, Personen, Ernährung und Nachricht ändern, nie Name oder Personen-Limit.
- Anmeldeschluss und „Antwort ändern erlaubt“ werden auch **in der Datenbank** geprüft, nicht nur im Browser.
- Nur eingetragene Admins können Gäste anlegen, löschen, die Liste sehen und exportieren.
- Über die allgemeine Einladung (ein QR-Code für alle) kann sich jeder mit dem Link eintragen.
  Brauchst du das nicht, setze `"open_invitation": false`.

## Aufbau

```
firebase.json            Hosting-Einstellungen (/i/<code> → Einladungsseite)
.firebaserc              Projekt-ID
firestore.rules          Zugriffsregeln + Admin-Adressen
public/event.json        ← pro Event anpassen
public/index.html        Einladungsseite (allgemein und persönlich)
public/admin.html        Dashboard
public/js/               Logik (common.js, invite.js, admin.js)
public/css, themes/      Layout und Designs
public/vendor/           QR-Code- und Excel-Bibliothek (lokal, kein CDN nötig)
```
