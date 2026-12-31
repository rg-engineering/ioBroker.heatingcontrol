# Implementierungsplan: Issue #953 – Heizperiode per Datenpunkt

**Issue:** [#953 – HeatingPeriodAsDP funktioniert nicht korrekt](https://github.com/rg-engineering/ioBroker.heatingcontrol/issues/953)
**Arbeits-Branch:** `feature/issue-953-heating-period-datapoints`
**Status:** Phase 1 bis 3 implementiert; Phase 4 ist nicht freigegeben.

## Ziel und Umfang

Die auswählbare Datenpunkt-Steuerung der vordefinierten Heizperiode soll von der Initialisierung bis zur Laufzeit konsistent funktionieren. Außerdem soll ein bloßes Auswählen eines Raums oder einer Funktion in der Admin-Oberfläche keine Konfigurationsänderung und keinen aktivierten Speichern-Button verursachen.

Im Umfang:

- Heizperiodenstart und -ende je nach Konfiguration einheitlich aus Instanzwerten oder Datenpunkten lesen.
- Gültigkeit der Datumsangaben prüfen und den aktiven Zeitraum einschließlich Jahreswechsel berechnen.
- Änderungen der Start-/End-Datenpunkte unverzüglich auf Status und Zeitplanung anwenden.
- Admin-Auswahlzustände von persistierten Adaptereinstellungen trennen.
- Standardwerte, Info-Datenpunkte, Übersetzungen und Nutzer-Dokumentation konsistent halten.

Nicht im Umfang: Neugestaltung der Heizungssteuerung oder sonstige unabhängige Admin-/Adapterfehler.

## Analyse des ursprünglichen Ist-Zustands

- `main.js`, `checkHeatingPeriod()` prüft beim Adapterstart ausschließlich `adapter.config.FixHeatingPeriodStart` und `adapter.config.FixHeatingPeriodEnd`. `HeatingPeriodAsDP` wird dabei nicht berücksichtigt. Bei abweichenden oder leeren Konfigurationswerten kann die Initialprüfung `HeatingPeriodActive` auf `false` setzen, obwohl die Datenpunktwerte eine aktive Periode beschreiben.
- `lib/cronjobs.js`, `CreateCron4HeatingPeriod()` liest bei `HeatingPeriodAsDP` bereits die States `FixHeatingPeriodStart` und `FixHeatingPeriodEnd`. Cron-Planung und initiale Statusberechnung verwenden damit unterschiedliche Datenquellen.
- Der Handler für Änderungen dieser States in `main.js` plant Cron-Jobs neu, ruft aber die Statusprüfung nicht auf. Eine Änderung der Werte muss daher nicht sofort den aktuellen Status aktualisieren.
- Der Cron-Code enthält eine lokale Datumsvalidierung; die Startprüfung parst die Konfigurationsstrings separat. Die Prüfungen unterscheiden sich und die Cron-Prüfung validiert aktuell insbesondere nicht jeden tatsächlich existierenden Kalendertag.
- `lib/datapoints.js` erstellt und initialisiert die steuernden States nur bei aktivierten Optionen. Die Info-States für Start und Ende werden dagegen aus der Instanzkonfiguration befüllt.
- `HeatingPeriodAsDP` ist im Admin-Formular vorhanden, aber der Übersetzungsschlüssel fehlt in den Admin-Sprachdateien. Der native Standardwert ist in `io-package.json` nicht explizit gesetzt.
- Die Datenpunkt-Defaults `01.10` / `01.04` weichen von den nativen Instanzdefaults `01.10.` / `31.03.` ab.
- `src-admin/src/Tabs/RoomSettings.tsx` ruft beim Ändern der Raum- und Funktionsauswahl `changeNative()` auf und schreibt `roomSelector` bzw. `functionSelector` in die native Konfiguration. Damit wird eine UI-Auswahl als persistierte Konfigurationsänderung behandelt.

## Vorgeschlagene Umsetzung

### Phase 1 – Gemeinsame Heizperiodenlogik (implementiert)

1. Eine gemeinsame, testbare Logik zum Lesen und Validieren der Start-/Endwerte einführen und von Initialprüfung sowie Cron-Planung wiederverwenden.
2. Bei `HeatingPeriodAsDP === true` beide Werte aus den States lesen; andernfalls beide aus der Adapterkonfiguration. Nicht stillschweigend je einen DP-Wert mit einem Config-Wert mischen, wenn ein State fehlt oder ungültig ist.
3. Kanonisches Format für Benutzer ist `DD.MM`, zum Beispiel `01.10` und `31.03`. Aus Rückwärtskompatibilitätsgründen bleiben zusätzlich die schon vom Cron-Code akzeptierten Trennzeichen Punkt, Komma, Schrägstrich, Bindestrich oder Leerzeichen sowie ein optionaler abschließender Punkt gültig.
4. Ungültige, fehlende oder nur teilweise gesetzte Werte mit einer klaren Adaptermeldung behandeln und nicht als erfolgreiche Periode interpretieren.
5. Den aktiven Zeitraum korrekt für normale und über Jahreswechsel laufende Perioden berechnen. Datumskonstruktion darf nicht von Tageswerten des aktuellen Datums abhängen, die bei `setMonth`/`setDate` in einen anderen Monat rollen.
6. Vorhandenes Randverhalten (Beginn/Ende des Zeitraums, Zeitzone sowie Cron-Ausführungszeiten) prüfen und in Tests festhalten, statt es unbeabsichtigt zu ändern.

### Phase 2 – Laufzeitänderungen und State-Lifecycle (implementiert)

1. Bei einer gültigen Änderung eines Start-/End-States werden Cron-Jobs neu aufgesetzt und anschließend wird `HeatingPeriodActive` sofort neu berechnet. Beide Aktionen verwenden denselben validierten State-Snapshot.
2. Die Initialisierung wartet `SetDefaults()` ab, bevor `checkHeatingPeriod()` ausgeführt wird. Die gemeinsame Quellenwahl liest die aktuellen State-Werte unabhängig davon, ob sie bestätigt (`ack`) sind.
3. Vorhandene Datums-States werden nicht gelöscht. Sie werden nur angelegt, abonniert und als Quelle verwendet, wenn `UseFixHeatingPeriod` und `HeatingPeriodAsDP` aktiv sind; bei deaktivierter Option bleiben vorhandene States erhalten, werden schreibgeschützt und mit einer Beschreibung versehen.
4. Die Info-States `info.FixHeatingPeriodStart` und `info.FixHeatingPeriodEnd` spiegeln die aktive Quelle wider. Im DP-Modus stammen sie aus denselben validierten States; ungültige Werte werden protokolliert und nicht durch Config-Werte ersetzt.

### Phase 3 – Admin-Oberfläche und Übersetzungen (implementiert)

1. Raum- und Funktionsauswahl werden als Admin-UI-Zustand geführt; ihre Änderung ruft kein `changeNative()` auf. Echte Änderungen an Raumdaten bleiben konfigurationswirksam.
2. `roomSelector` und `functionSelector` sind aus dem Konfigurationstyp entfernt. Alte Native-Werte werden nur als Initial-Fallback gelesen und beim nächsten Konfigurationswechsel, Import oder Export nicht weitergegeben.
3. Da Admin-Tabs unmounten, liegen die Auswahlwerte im übergeordneten App-State und werden instanzbezogen in `localStorage` gespeichert; sie bleiben so über Tabwechsel und erneutes Öffnen des Admins erhalten.
4. Die fehlende Übersetzung für `HeatingPeriodAsDP` wurde in allen elf von der Admin-App geladenen Sprachdateien ergänzt.

### Phase 4 – Defaults und Dokumentation (implementiert)

1. `HeatingPeriodAsDP: false` ist explizit als nativer Standardwert festgelegt.
2. Der gemeinsame Standardzeitraum ist `01.10` bis `31.03`, entsprechend den bestehenden nativen Konfigurationswerten. Neue Datenpunktwerte erhalten denselben Zeitraum. `SetDefault` überschreibt vorhandene States nicht; damit bleiben bisherige Werte wie `01.04` bei bestehenden Installationen erhalten.
3. Dokumentiert ist, dass Datenpunktwerte Tag und Monat ohne Jahr enthalten. Akzeptiert werden ein- oder zweistellige Tages-/Monatswerte, Punkt, Komma, Schrägstrich, Bindestrich oder Leerzeichen als Trenner sowie ein optionaler abschließender Punkt.
4. Die README beschreibt den implementierten Standard, die Opt-in-Aktivierung und das tatsächliche Laufzeitverhalten.

## Geplante Tests

Die vorhandenen Unit-Tests liegen in `test/unit.js`; neue Fälle sollten in das bestehende Testmuster integriert werden.

- Konfigurationsmodus verwendet die Instanzwerte und ignoriert Datenpunktwerte.
- DP-Modus verwendet beide DP-Werte auch dann, wenn die Instanzwerte abweichen.
- Ein fehlender/ungültiger DP-Wert wird nachvollziehbar gemeldet und führt nicht zu einer falsch als gültig behandelten Periode.
- Periode innerhalb eines Kalenderjahres, Periode über den Jahreswechsel, Start-/Endgrenzen sowie ungültiger Kalendertag.
- DP-Änderung aktualisiert sowohl Cron-Planung als auch `HeatingPeriodActive` ohne Adapterneustart.
- Neue Heizperioden-Datenpunkte erhalten `01.10` bis `31.03`; bereits vorhandene Werte werden nicht durch Defaults überschrieben.
- Raum-/Funktionsauswahl ruft keine native Konfigurationsänderung aus und erzeugt keine Dirty-Markierung; die Auswahl bleibt über Tabwechsel erhalten und echte Änderungen an Raumdaten bleiben speicherbar.

## Abnahmekriterien

- Startprüfung und Cron-Planung verwenden dieselbe aktive Quelle und dieselben Validierungsregeln.
- Bei DP-Modus steuern die beiden Datenpunkte den aktuellen Status nach Start und nach Änderung.
- Jahreswechsel- und Datumsgrenzen verhalten sich reproduzierbar und sind durch Tests abgesichert.
- Ungültige Eingaben werden explizit protokolliert; es gibt keinen stillen Rückfall auf Werte aus der anderen Quelle.
- Ein bloßer Raum-/Funktionswechsel aktiviert nicht den Speichern-Button; tatsächliche Konfigurationsänderungen funktionieren weiterhin.
- Die UI-Übersetzung, Defaults und README stimmen mit der implementierten Funktion überein.

## Upgrade-Kompatibilität

- Vorhandene Heizperioden-Datenpunkte werden nicht migriert oder mit Defaults überschrieben. Nur fehlende/uninitialisierte Werte erhalten den gemeinsamen Standardzeitraum.
