# Codex Hub

## Bisqwitt Hub: zentrale Browser-Anmeldung

Die Startseite ist ein eigener Dienst im Projektverzeichnis `C:\workspace\bisqwitt-hub`. Codex Hub akzeptiert weiterhin ausschliesslich `codex-hub.bisqwitt.dev`.

Sobald die eigenständige Lobby unter https://bisqwitt.dev/ erreichbar ist:

- Das gleiche zufällige `BISQWITT_SSO_SECRET` (64 Hex-Zeichen, nicht dein Zugangscode) im Codex-Hub-Service hinterlegen.
- `BISQWITT_SSO_ENABLED=1` setzen und neu deployen.
- Die Lobby prüft den Zugangscode zentral. Codex Hub tauscht ein kurzlebiges, einmaliges Ticket serverseitig über HTTPS ein und prüft jede Browser-Sitzung zentral. Abmelden in beiden Diensten widerruft den gemeinsamen Login. API-Tokens bleiben unabhängig.
- Ohne die Aktivierungsvariable bleibt die vorherige Anmeldung verfügbar. Das bestehende Volume und die ChatGPT-CLI-Anmeldung werden nicht geändert. Bei Ausfall der Lobby werden SSO-Anfragen abgelehnt.

## Railway unter codex-hub.bisqwitt.dev

Den Dienst aus dem Dockerfile bauen, ein einzelnes Volume unter `/data` einhängen und die Domain auf Port 8080 leiten. Der Dienst akzeptiert ausser dem Healthcheck nur den konfigurierten HTTPS-Host. Eine Instanz betreiben. Für einen anderen Host den Wert von `publicHost` und den Hosting-Test anpassen.

Im privaten Railway-Terminal des Containers als root ausführen

```sh
cat /data/private/login-code
gosu node codex login --device-auth
gosu node codex login status
```

Den ersten Wert nur im Passwortmanager speichern und im Browser einfügen. Die folgenden Befehle verbinden die CLI einmalig mit dem eigenen ChatGPT-Konto. Falls die Shell CODEX_HOME nicht übernimmt, zuvor `export CODEX_HOME=/data/codex HOME=/home/node` setzen. Niemals Codes ins Git-Repository, in Logs oder den Chat kopieren. Für ein eigenes, einzigartiges Passwort (20 bis 256 Zeichen) im privaten Railway-Terminal als root ausführen:

```sh
node /app/password.mjs
```

Das Passwort wird verdeckt abgefragt und nur nach Bestätigung in der privaten Datei auf dem Volume gespeichert. Danach den Railway-Service neu starten. Bestehende Browser-Sitzungen verfallen beim Neustart; API-Tokens separat widerrufen.

Als erstes Projekt `/data/projects/start` hinzufügen. Git-Repositories im Railway-Terminal als Benutzer node unter `/data/projects` klonen. Der Server hat keinen Zugriff auf lokale Windows-Ordner. Nur eigene, vertrauenswürdige Projekte verwenden. Das Volume enthält sensible Daten inklusive Codex-Anmeldung und Gesprächsverlauf. Der Codex-Prozess läuft im selben Container wie der Hub. Bei nicht verfügbarer Linux-Sandbox keine unsicheren Ausführungsoptionen setzen.

## Codex-Ausführung auf Railway Sandbox (VM)

Normale Railway-Service-Container können die für Codex notwendige Linux-Sandbox nicht starten. Der Webdienst und die Datenbank bleiben dort; Codex, Git-Diff und die Projektordner befinden sich in einer separaten Railway-VM. Die VM verwendet einen unprivilegierten Benutzer. Die interne Codex-Sandbox bleibt aktiviert. Die Verbindung erfolgt über die dokumentierte Railway Sandbox HTTP API. Kein öffentlicher Port und keine Railway-Zugangsdaten in der VM erforderlich.

1. Im selben Railway-Projekt und Environment wie Codex Hub unter Settings → Tokens einen Project-Token erstellen. Den Token nicht in Befehls-History, Git oder Chat schreiben.
2. Für Hobby/Pro im lokalen Codex-Hub-Ordner einmal das Railway SDK installieren, den Project-Token als temporäre Umgebungsvariable setzen und die VM einrichten. Das Skript erstellt eine kostenpflichtige VM mit automatischem Schlaf nach fünf Minuten Inaktivität, ohne automatische Disk-Löschung. Es überträgt nur die notwendigen Worker-Dateien:

   ```powershell
   npm install --no-save --package-lock=false railway
   $secret = Read-Host "Railway Project-Token" -AsSecureString
   $env:RAILWAY_TOKEN = [System.Net.NetworkCredential]::new("", $secret).Password
   node provision-sandbox.mjs --create
   Remove-Item Env:RAILWAY_TOKEN
   $secret.Dispose()
   ```

   Falls das Setup nach der Erstellung fehlschlägt, mit demselben Token `node provision-sandbox.mjs --resume <Sandbox-ID>` ausführen. Dadurch wird keine weitere VM erstellt.

3. Die ausgegebene Sandbox-ID notieren. Mit `railway sandbox ssh --id <Sandbox-ID>` verbinden. Codex **in der VM**, nicht im normalen Service, anmelden:

   ```sh
   runuser -u codex-worker -- env HOME=/home/codex-worker CODEX_HOME=/home/codex-worker/.codex PATH=/opt/codex-worker/bin:/usr/bin:/bin /opt/codex-worker/node_modules/.bin/codex login --device-auth
   runuser -u codex-worker -- env HOME=/home/codex-worker CODEX_HOME=/home/codex-worker/.codex PATH=/opt/codex-worker/bin:/usr/bin:/bin /opt/codex-worker/node_modules/.bin/codex login status
   ```

4. Am normalen Codex-Hub-Service die Variablen `CODEX_RAILWAY_SANDBOX_ID` und `CODEX_RAILWAY_PROJECT_TOKEN` setzen, dann die neue Hub-Version deployen. Railway stellt `RAILWAY_ENVIRONMENT_ID` automatisch bereit. Die Variablen immer gemeinsam setzen. Der Project-Token bleibt im Webdienst; er wird weder an Codex noch an die VM gesendet. Keine Tokens im Chat teilen.
5. SSH schliessen und den Hub mit dem vorhandenen Projekt `/data/projects/start` testen. Vorhandene Projekte mit diesem Pfad auf dem Service-Volume werden nicht automatisch zur VM kopiert. Repositories als codex-worker in der VM unter `/data/projects` klonen. Die VM schläft, wenn sie nicht verwendet wird; der nächste API-Auftrag weckt sie. Eine VM-Löschung löscht ihren Inhalt. Projekte unabhängig in Git sichern. Ein Stopp sendet ein Abbruchsignal an Railway; bei Netzwerkfehlern ist ein sofortiger Stopp nicht garantiert, und bereits ausgeführte Änderungen bleiben bestehen.

Die Einrichtung wurde lokal mit simulierten API-Antworten getestet. Die tatsächliche Railway-API-Verbindung muss nach dem Deployment überprüft werden.

## GitHub-Repositories und automatische Deployments

Die GitHub-Integration ist für die gehostete Variante mit Railway Sandbox vorgesehen.

1. Unter [GitHub → Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens/new) einen Token für den richtigen Repository-Eigentümer erstellen. Nur die gewünschten Repositories auswählen und **Contents: Read and write** erlauben (Metadata: Read-only wird automatisch gesetzt). Für die Anzeige von GitHub-Checks und Deployment-Meldungen zusätzlich **Checks**, **Commit statuses** und **Deployments** jeweils Read-only erlauben, soweit verfügbar. Tokens mit Ablaufdatum verwenden.
2. In Railway am *Codex-Hub-Service* die Variable **CODEX_GITHUB_TOKEN** hinzufügen. Nicht im Repository, Client-Code oder Sandbox-Environment speichern. Der Git-Worker erhält den Token nur für die jeweilige Netzwerkoperation; der Codex-Worker erhält ihn nicht.
3. Die bestehende VM mit `node provision-sandbox.mjs --resume <Sandbox-ID>` aktualisieren (Railway Project-Token wie oben temporär setzen). Das Setup lässt die Codex-Anmeldung und die Projekte bestehen und installiert den separaten Git-Worker. Danach Codex Hub erneut deployen.
4. Im Hub **GitHub importieren** auswählen, das Repository suchen und importieren. Importiert wird der Default-Branch in `/data/projects/github/owner/repo`. Danach wie gewohnt mit Codex im Modus **Projekt bearbeiten** arbeiten.
5. Vor Änderungen gegebenenfalls **Pull** drücken. Pull synchronisiert nur bei sauberem Arbeitsverzeichnis und nur per Fast-forward. Unter **Git-Diff** auch neue, nicht ignorierte Dateien kontrollieren. **Commit & Push** erstellt bei Bedarf einen Commit mit automatischer Nachricht und pusht direkt. Der Push kann ein Deployment auslösen. Der Hub prüft den Diff erneut, blockiert typische Geheimdateien und führt niemals einen Force-Push aus. Trotzdem sämtliche Änderungen selbst auf vertrauliche Daten prüfen.
6. Bei einem Railway-Dienst mit verbundenem GitHub-Repository und Auto-Deploy auf diesem Branch startet Railway nach dem erfolgreichen Push den Build. **Deployment** zeigt die von GitHub gemeldeten Commit-Checks und Deployments (falls vorhanden und vom Token lesbar); den verbindlichen Status im Railway-Dashboard kontrollieren.

Die Git-Metadaten importierter Repositories und die GitHub-Anmeldung werden getrennt vom Codex-Benutzer verwaltet. Nutze die Git-Buttons im Hub; ein direkter Git-Push aus der Codex-Konversation ist nicht vorgesehen. Branch-Schutzregeln von GitHub gelten weiterhin. Token bei Verlust widerrufen; auf die notwendigen Repositories beschränken. Nur vertrauenswürdige eigene Repositories importieren und keinerlei produktive Secrets in Projektdateien ablegen.
## Projektordner und Gespräche

Mit **Neuer Ordner** in der Seitenleiste einen eigenen Projektordner anlegen. Es werden keine Beispielordner oder Beispielgespräche angelegt. Ein Ordner kann einem bestehenden Arbeitsprojekt zugeordnet werden; alternativ im geöffneten Ordner **Repository verbinden** verwenden, um ein GitHub-Repository zu importieren und direkt zu verknüpfen. Jedes Gespräch im Ordner verwendet dieses Arbeitsprojekt. Unter einer Ordnerüberschrift können beliebig viele unabhängige Gespräche begonnen werden.

Über das Menü eines Ordners lässt er sich umbenennen oder entfernen. Ein Gespräch kann über sein Menü in einen kompatiblen Ordner verschoben werden. Wird ein Gespräch in einen noch nicht verknüpften Ordner verschoben, übernimmt dieser dessen Arbeitsprojekt. Ein Ordner mit Gesprächen kann erst nach dem Verschieben dieser Gespräche einem anderen Arbeitsprojekt zugeordnet werden. Das Entfernen eines Ordners verschiebt alle enthaltenen Gespräche in die ungruppierte Liste; Code, Repositories und Gesprächsinhalte werden nicht gelöscht.

Die Ordner und Verknüpfungen werden im bestehenden Hub-Volume in SQLite gespeichert und erfordern keine Änderung an der Railway-VM.
## Lokal verwenden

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

## Chat und Modelle

Enter sendet die Nachricht, Umschalt + Enter fügt eine Zeile ein. Beim Anmelden und beim Klick auf den Verbindungsstatus lädt der Worker die sichtbaren Modelle über Codex (model/list). Falls die Abfrage keine Modelle liefert, nutzt er den lokalen Modellcache. Bleibt die Liste leer, stehen Standardmodell und eigene Modell-ID zur Verfügung. Die Auswahl bleibt im Browser gespeichert. API-Aufträge verwenden weiter ihr bisheriges Standardmodell.

Für Railway den Worker wie unter GitHub mit `node provision-sandbox.mjs --resume <Sandbox-ID>` aktualisieren und den Hub neu deployen. Ein alter Worker ignoriert die Modellwahl.

Der Browser rendert Markdown und Code lokal. Mermaid-Diagramme in Codeblöcken mit der Sprache `mermaid` laufen in einem isolierten Frame. Die Dateien unter vendor stammen aus marked 18.4.4, DOMPurify 3.5.2, Mermaid 13.0.0 und @highlightjs/cdn-assets 11.13.0.

## API-Nutzung

Unter **API-Zugänge → API-Nutzung** zeigt der Hub die authentifizierten HTTP-Anfragen nach Zugang und Zeitraum, getrennt nach KI-Aufträgen und Statusabfragen. Der Verlauf enthält HTTP-Status und Laufzeit, Auftragstatus und die tatsächlich von Codex CLI im JSON-Ereignis `turn.completed` gemeldeten Input-, Output- und (falls vorhanden) Cache- und Reasoning-Tokens. Cache und Reasoning sind Teil der jeweiligen Gesamtwerte und werden nicht nochmals dazuaddiert. Fehlende CLI-Messwerte, auch bei Fehlern oder Abbrüchen, erscheinen als nicht gemessen. Tokenzahlen lassen sich nicht direkt in ChatGPT-Kontingent-Prozente oder Kosten umrechnen.

Die Aufzeichnung beginnt mit dieser Version. Sie liegt in der bestehenden SQLite-Datenbank auf dem Volume; auch nach dem Widerruf eines Zugangs bleiben seine protokollierten Anfragen sichtbar. Gespeichert werden bis zu 2'000 Zeichen einer Textanfrage beziehungsweise Metadaten einer Testanfrage (kein Quellcode oder Diff). Keine Bearer-Token oder HTTP-Header werden ins Nutzungsprotokoll geschrieben. Die Vorschau kann vertrauliche Informationen enthalten; API-Aufrufer sollten keine Geheimnisse mitsenden. Die Daten sind nur über die angemeldete Browser-Administration sichtbar. Es gibt derzeit keine automatische Löschung des Verlaufs.

Bei Railway mit separater Sandbox muss zusätzlich zur Hub-Version der Worker in der bestehenden VM aktualisiert werden: `node provision-sandbox.mjs --resume <Sandbox-ID>` (wie oben mit einem temporären Railway Project-Token). Ohne aktualisierten Worker bleiben die Tokenzahlen unbekannt. Es wird keine neue Sandbox erstellt.

API-Aufträge (`ask` und `tests`, einschliesslich /api/generate und /v1/jobs) verwenden fest GPT-6.2 Sol (`gpt-6.2-sol`) mit Reasoning Effort `medium`. API-Aufrufer können diese Einstellung nicht überschreiben. Die Modellauswahl im normalen Chat bleibt unabhängig.

## Mac Build Worker (private iOS builds)

The Mac worker connects outbound via HTTPS to Codex Hub. No inbound port or SSH
is required. Only the owner of Bisqwitt Hub may manage Mac builds in SSO mode;
deploy the matching Bisqwitt Hub owner-claim update first.
Existing Railway Codex and Git tasks continue to run as before.

1. On the Mac, install Node.js 22 or newer and Xcode; confirm
   `node --version` and `xcodebuild -version`. Open Xcode once and complete its
   initial setup. Keep the Mac awake and connected to the internet.
2. In Codex Hub, open **Mac Builds**, create a worker token, and copy it privately.
   On the Mac, open Terminal and run:

   ```sh
   umask 077
   mkdir -p ~/.bisqwitt-mac-worker
   cd ~/.bisqwitt-mac-worker
   curl --fail --silent --show-error https://codex-hub.bisqwitt.dev/mac-worker.mjs -o mac-worker.mjs
   read -rs 'WORKER_TOKEN?Worker token: '; echo
   printf '%s\n' "$WORKER_TOKEN" > token
   unset WORKER_TOKEN
   ```

   The read command assumes macOS's default zsh. Never paste the token into a
   chat, command argument, or Git repository.

3. Create a test config first:

   ```sh
   cat > config.json <<'JSON'
   {"projects":[{"id":"test","name":"Mac connection test","directory":"/tmp","commands":[["/usr/bin/sw_vers"]]}]}
   JSON
   node mac-worker.mjs
   ```

   In the Hub, check that the worker is online and start the connection test.
   Leave the process running for now. Stop it with Ctrl+C before editing the config.
4. Configure a real project using its local absolute Git clone directory and
   locally approved executables in the commands array. For example, use
   `["/usr/bin/git","pull","--ff-only"]` followed by an absolute path to a
   locally reviewed build/distribution script. The Hub never sends shell commands,
   paths or arguments to the Mac. Do not use sudo or grant full disk access.
5. For native iOS, register your iPhone UDID in the Apple Developer portal,
   configure the correct signing team and bundle ID in Xcode, and manually
   verify an archive/export as an Ad Hoc / Release Testing signed IPA once.
   Save Xcode's generated ExportOptions.plist and use it in the local script
   (`xcodebuild archive`, then `xcodebuild -exportArchive`). Configure a private
   distribution route, e.g. Firebase App Distribution using a dedicated
   service account credential stored outside the project.
   Verify installation on your phone before automating it.

The first version supports explicit manual build requests. Automatic Git-push
triggers, automatic startup and live terminal/development on the Mac are not
included yet. Build output stays on the Mac; the Hub shows status and step number.
The worker stops accepting new requests when disconnected; an already started
local process may continue. If a connection is lost, inspect the Mac before
starting another build. Token rotation revokes the preceding worker token.

### OTA distribution via Bisqwitt Storage

Set the same separate random 64-hex MAC_DEPLOY_STORAGE_TOKEN on the
Codex Hub and Storage Railway services. Do not use or expose the Mac worker
token here. Deploy Storage first, then Codex Hub. Update mac-worker.mjs on
the Mac from the existing download URL without replacing the token file.

Add an optional "ipa" property to a locally configured project in config.json,
pointing at the signed IPA after the configured commands finish. The worker
extracts app name, bundle ID and build number, requests a private upload
signature, sends the IPA directly to the bucket and confirms its size.
Successful jobs have an Install on iPhone button. It creates a signed
10-minute web install link; its manifest provides a short-lived S3 download
URL. iOS still prompts the user to confirm installation. A registered,
correctly provisioned iPhone is required.

For a first test, use a known exported IPA and a harmless command such as
/usr/bin/sw_vers, then replace the command list with archive/export commands
using the project's scheme and the known working ExportOptions.plist.
A build job without an "ipa" property still works as before.
No automatic build-artifact retention is configured yet.

## Bisqwitt Git und automatische iOS-Builds

- In Gitea unter Settings / Applications einen Token des Benutzers `bisqwitt` mit `write:repository` und `read:user` erstellen. Private Repositories muessen erlaubt sein.
- Den Token im Railway-Service Codex Hub als `CODEX_GITEA_TOKEN` hinterlegen. Ein separates dauerhaftes Webhook-Secret wird im Hub-State generiert; optional kann `CODEX_GITEA_WEBHOOK_SECRET` vorgegeben werden.
- Im Hub legt **+ Projekt** ein privates, initialisiertes Repository auf Bisqwitt Git an. **Bisqwitt Git importieren** verbindet bestehende Repositories. GitHub-Projekte bleiben unveraendert.
- Auf dem Mac das private Repository einmalig klonen/verbinden, einen Git-Token mit Leseberechtigung im macOS-Schluesselbund speichern und eine saubere Checkout des richtigen Branches sicherstellen. Xcode-Signierung und IPA-Build-Skript einmalig konfigurieren.
- Die aktuelle mac-worker.mjs vom Hub herunterladen. Im vorhandenen Projekt-Eintrag in config.json das Feld `"git": {"repo":"bisqwitt/mise","branch":"main","remote":"bisqwitt"}` ergaenzen (Remote-Name ggf. anpassen). Worker neu starten. Der Remote muss HTTPS auf git.bisqwitt.dev nutzen.
- Im Hub unter **Mac Builds** das importierte Git-Projekt und sein konfiguriertes Mac-Projekt auswaehlen und **Push-Build aktivieren**. Das registriert einen signierten Gitea-Push-Webhook.
- Ein Push auf den verbundenen Branch erzeugt einen dauerhaften Build-Auftrag. Der Worker prueft die Commit-ID und aktualisiert den sauberen Checkout nur per Fast-Forward. Anschliessend fuehrt er das lokal autorisierte Build-Skript aus, laedt eine frische IPA hoch und zeigt den Installationsbutton an. Ein spaeterer Push kann einen frueheren Auftrag ueberholen; in diesem Fall wird der alte Commit nicht gebaut. Installation auf dem iPhone erfolgt per Antippen, nicht still im Hintergrund.

### iOS-Projekte automatisch in Mac Builds einrichten

- Einmalig den aktuellen Mac-Worker herunterladen und den launchd-Dienst neu starten. Vorhandene manuelle config.json-Projekte bleiben erhalten.
- Ein Repository im Codex Hub erstellen oder importieren. Im Bereich **Mac Builds > iOS-Projekt einrichten** das Repository auswählen und der Ausführung des vertrauenswürdigen Projektcodes zustimmen.
- Der Mac klont das Repository in einen separaten Checkout unter `~/.bisqwitt-mac-worker/managed`. Git-Zugriff verwendet den bestehenden macOS-Schlüsselbund für den Benutzer `bisqwitt` und HTTPS. Falls noch kein Git-Token gespeichert ist, muss dieser einmalig im Schlüsselbund hinterlegt werden. Der Hub überträgt seinen Gitea-Token nicht an den Mac.
- Der Worker erkennt Xcode-Workspace/Projekt und iOS-App-Scheme; bei Mehrdeutigkeit kann ein relativer .xcodeproj/.xcworkspace-Pfad und Scheme im Formular vorgegeben werden. Nur iOS-App-Schemes werden registriert, keine beliebigen Befehle. Nach erfolgreicher Einrichtung aktiviert der Hub den Push-Webhook und stellt den ersten Build in die Warteschlange.
- Verwaltete Projekte verwenden den festen Xcode-Archive- und Release-Testing-Exportprozess mit automatischer Signierung. Apple-Developer-Team, Zertifikate, Geräte und gegebenenfalls Berechtigungen müssen im Xcode-Projekt bzw. auf dem Mac vorhanden sein. Andere Build-Frameworks und manuelle Signing-Profile werden in diesem Modus nicht automatisch eingerichtet; dafür bleiben die bisherigen lokalen Worker-Einträge verfügbar.
- Fehlgeschlagene Einrichtungen lassen sich mit korrigiertem Scheme/Projektpfad erneut einreichen. Bestehende manuell konfigurierte App-Repositories können wie bisher verknüpft werden, statt einen zweiten Checkout zu erzeugen.

### Neue SwiftUI-App direkt aus Codex Hub

Unter **+ Projekt** den Typ **iOS-App (SwiftUI)** wählen, einen App-Namen und beim ersten Mal die zehnstellige Apple Team ID eingeben. Der Repository-Name wird vorgeschlagen; aus ihm wird der Bundle Identifier `dev.bisqwitt.<repository-name>` gebildet. Die Team ID (kein Zugangstoken) wird im Hub-State gespeichert.
Der Hub erstellt ein privates Repository und schreibt das Xcode-Projekt, ein geteiltes Scheme, die SwiftUI-Startansicht und .gitignore in einem Commit. Das Projekt verwendet iOS 17 als Mindestversion, automatische Apple-Signierung und die konfigurierte Team ID. Danach wird das Repository in die Sandbox importiert und bei verfügbarem Mac-Setup der erste Build inklusive Push-Webhook eingeplant. Ist der Worker veraltet oder eine Infrastrukturkomponente fehlt, bleibt das Projekt erhalten; die Einrichtung kann in Mac Builds nachgeholt werden. Nicht-iOS-Projekte bleiben unverändert.
