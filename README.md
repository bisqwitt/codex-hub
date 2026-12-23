# Codex Hub lokal verwenden

1. Node.js 22.23 oder neuer und Codex CLI mit ChatGPT-Anmeldung werden benötigt. Bei fehlender Anmeldung einmal im Terminal `codex login` ausführen. Der Hub sucht unter Windows auch die CLI aus der VS-Code-Erweiterung. Bei Bedarf den Pfad zur ausführbaren Datei in `CODEX_BIN` setzen.
2. Im Hauptordner `Codex-Hub.cmd` doppelklicken. Alternativ `npm start` starten und http://127.0.0.1:4321/ öffnen.
3. Den Code aus dem Terminalfenster im Browser eingeben. Er wechselt bei jedem Serverstart. Die Sitzung gilt im Tab bis zu acht Stunden.
4. Unter **+ Projekt** den absoluten Pfad zu einem vertrauenswürdigen Arbeitsordner eingeben. Zuerst mit «Nur lesen» nach der Projektstruktur fragen. «Projekt bearbeiten» erlaubt Änderungen und Befehle innerhalb der Codex-Sandbox. Git-Diff zeigt den aktuellen Stand gegenüber HEAD und listet neue Dateien auf. Ein Stopp macht Änderungen nicht rückgängig.

Der Hub verarbeitet jeweils einen Auftrag. Das Browserfenster darf geschlossen werden. Das Terminal muss offen bleiben. Der Verlauf zeigt die letzten 100 Aufträge. Für Folgefragen werden bis zu fünf abgeschlossene Gesprächsschritte mit insgesamt bis zu 24 000 Zeichen mitgegeben. Beim Neustart werden unterbrochene Aufträge als Fehler markiert.

## Testwerk

Unter **API-Zugänge** einen Token mit der Berechtigung **Testvorschläge** erstellen und sofort kopieren. Testwerk neu starten und im Projekt das Modell `codex-local` auswählen. Den Token mit Präfix `cx_` einfügen. Für die Pipeline bleibt `ATG_TOKEN` der separate Testwerk-Zugang. Nur persönliche, vertrauenswürdige Automatisierungen anbinden. Ein externer GitLab-Runner erreicht diese lokale Installation nicht.

Testwerk verwendet synchron `POST /api/generate` auf Port 4321. Bei belegtem Hub später wiederholen. Testvorschläge und Mutationen werden strukturell geprüft. Vor Ausführung Code selbst prüfen. Das USD-Budget von Testwerk begrenzt keine Codex-Aufträge.

## Eigene Automatisierung

Einen Token für **Textanfragen** in der Umgebungsvariable `HUB_TOKEN` der aufrufenden Anwendung hinterlegen. Beispiel mit Node.js in einer mjs-Datei

```js
const headers = { Authorization: 'Bearer ' + process.env.HUB_TOKEN, 'Content-Type': 'application/json' };
const url = 'http://127.0.0.1:4321/v1/jobs';
const response = await fetch(url, {
  method: 'POST', headers, redirect: 'error',
  body: JSON.stringify({ prompt: 'Erkläre die Randfälle dieser Funktion ...' })
});
if (!response.ok) throw Error('Auftrag abgelehnt ' + response.status);
const {id} = await response.json();
for (;;) {
  await new Promise(resolve => setTimeout(resolve, 2000));
  const res = await fetch(url + '/' + id, { headers, redirect: 'error' });
  if (!res.ok) throw Error('Abruf fehlgeschlagen ' + res.status);
  const job = await res.json();
  if (job.status === 'done') { console.log(job.answer); break; }
  if (['error', 'cancelled'].includes(job.status)) throw Error(job.detail);
}
```

Mit Testberechtigung erwartet derselbe Endpunkt stattdessen etwa

```json
{"source":"src/tax.py","code":"def tax(x): return x * 0.2","diff":"+def tax(x): return x * 0.2","language":"Python","framework":"pytest","requirements":"20 Prozent Steuer","context":{}}
```

Nur derselbe Token kann seine Aufträge über die API abrufen. Widerrufen stoppt auch offene Aufträge. API-Aufträge erhalten ein temporäres Arbeitsverzeichnis, Lesemodus und deaktivierte Shell-Werkzeuge. Keine fremden Aufträge annehmen.

## Daten und Grenzen

Die lokale SQLite-Datei `.data/hub.sqlite` enthält Projektpfade, Gesprächsinhalte und Ergebnisse im Klartext sowie Hashes der API-Tokens. Codex verarbeitet eingesandten Code und Kontext über die angemeldete Sitzung bei OpenAI. Keine Geheimnisse mitsenden. Keine Portweiterleitung oder öffentlichen Tunnel einrichten. Für externes Hosting müssen insbesondere Anmeldeverfahren, HTTPS, Dateizugriff und Prozessisolation neu geprüft werden.
