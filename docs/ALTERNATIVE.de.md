# Deine Fassung des virtuellen Patienten (`marco-alternative`)

Englische Hauptfassung mit allen Belegen: [ALTERNATIVE.md](ALTERNATIVE.md) · Ablauf der Vorführung: [DEMO-SCRIPT.md](DEMO-SCRIPT.md) ·
Messung des Patienten: [PATIENT-EVAL.md](PATIENT-EVAL.md) · Messung der Stimme: [VOICE-PROBE.md](VOICE-PROBE.md)

## Was ist das?

```text
      DU  (sprichst ins Mikrofon oder tippst)
       │ Frage                              ▲ Antwort mit Stimme
       ▼                                    │
  ┌─────────────────────────────────────────────────┐
  │ 1  SPRECHER   KI-Modell, spielt den Patienten   │◀──────────────┐
  └─────────────────────────────────────────────────┘               │ Anweisung: nur das,
       │ beide Sätze                                                │ was jetzt gesagt werden darf
       ▼                                                            │
  ┌──────────────────────┐  Notizen   ┌───────────────────────────────┐        ┌──────────────┐
  │ 2  BEOBACHTER        │ ─────────▶ │ 3  CODE   feste Regeln        │ ◀───── │ 4  FALLAKTE  │
  │ zweites KI-Modell,   │            │ Vertrauen, Freigabe, Stufen,  │        │ die Wahrheit │
  │ hört mit, führt Buch │            │ Note                          │        └──────────────┘
  └──────────────────────┘            └───────────────────────────────┘
```

Es ist das Programm des Teams mit einer anderen Patienten-Logik. Ein KI-Modell spricht. Ein zweites hört mit und schreibt auf. Einfache,
nachlesbare Regeln im Code entscheiden, was der Patient sagen darf. Dazu kommen eine nüchternere Bewertung, ein Zeitlimit, eigene Figuren,
ein Stummschalter und ein Weg zurück, wenn die Verbindung abreißt.

Es ist kein Neubau. Alles vom Team ist drin, auch seine letzte Änderung aus der Nacht (Stand `65a4643`: Titel und Akte verraten nichts mehr, Besucher bleiben
namenlos, bis sie sich vorstellen, sitzende Patienten bleiben sitzen). Wo sich beides widersprach, gilt: Was du siehst, entscheidet das Team; was der Patient
sagt und wie bewertet wird, diese Fassung. „Zweig“ heißt: eine eigene Fassung neben der des Teams; die Fassung des Teams bleibt unberührt.
Die App ist auf Englisch, weil die Aufgabe einen englisch sprechenden Patienten verlangt.

## So startest du es

Du brauchst **Node 24** (das Programm, das die App ausführt), **Chrome** und für die Stimme einen **OpenAI-Schlüssel**.

Einmalig: den Zweig in einen eigenen Ordner laden. Das ändert nichts am Ordner des Teams.

```powershell
git clone -b marco-alternative https://github.com/Kr00x/VIP-Hackatum.git vip-alternative
cd vip-alternative
npm.cmd ci                       # lädt die benötigten Bausteine
npm.cmd run fetch-models         # optional: Webcam-Modelle auf die Platte holen
```

Jedes Mal, in PowerShell im Projektordner:

```powershell
node --version                   # muss mit v24 anfangen
$env:OPENAI_API_KEY = "sk-..."   # dein Schlüssel, gilt nur für dieses Fenster
$env:VITE_PORT = "5174"          # Adresse der Seite
$env:PORT = "8788"               # Adresse des Servers dahinter
npm.cmd run dev
```

Dann <http://127.0.0.1:5174> öffnen. Beenden: im Fenster `Strg+C`. Mit diesen zwei Zahlen läuft es neben der Fassung des Teams
(dort 5173 und 8787). Kommt „Port 5174 is already in use“, läuft es schon: einfach die Adresse öffnen.

Auf main-pc liegt Node 24 in `C:\ws\tools\node24` und der Schlüssel in der Windows-Benutzervariable `VIP_OPENAI_API_KEY`:

```powershell
cd C:\ws\VIP-Marco\eigene-version
$env:Path = "C:\ws\tools\node24;$env:Path"
$env:OPENAI_API_KEY = [Environment]::GetEnvironmentVariable('VIP_OPENAI_API_KEY','User')
```

**Welche Modelle laufen?** Die Adresse <http://127.0.0.1:8788/api/health> zeigt es. Normal ist: Stimme `gpt-realtime-2.1`, Beobachter `gpt-6-luna`,
Bericht `gpt-6.1-terra`. Darf der Schlüssel eines der Textmodelle nicht benutzen, nimmt der Server von selbst `gpt-5.4-mini`.

**Ohne Schlüssel** läuft die App auch: getippt, mit einem einfachen Patienten nach festem Skript, ohne Stimme.

## So bedienst du es

1. **Fall wählen.** Hannah und Claire haben dieselbe Krankheit, sind aber zwei verschiedene Menschen. *Training* zeigt Hilfen, *Test* nicht.<br>
   ![Startbildschirm](img/01-cases.png)

2. **Aufgabe lesen**, dann *Begin encounter*. Der Browser fragt nach Mikrofon und Kamera. Ohne Kamera geht es auch.
3. **Reden oder tippen.** Beides geht gleichzeitig. Links oben steht, ob die Stimme verbunden ist. Der Untertitel erscheint, sobald der Patient spricht.<br>
   ![Frank im Raum](img/03-room.png)

4. **`L` drücken: die Logik-Ansicht.** Sie zeigt Vertrauen, jeden zurückgehaltenen Punkt und warum sich etwas geändert hat.<br>
   ![Logik-Ansicht](img/04-logic.png)

5. **Zeit.** Nach 10 Minuten (im Flur-Fall 12) kommt im Training ein Hinweis, im Test endet das Gespräch nach 10 Sekunden von selbst.
6. ***End encounter*** öffnet den Bericht: Punkte, was gut war, was fehlte, mit Belegen aus dem Gespräch.<br>
   ![Bericht](img/05-report.png)

| Taste | Wirkung |
| --- | --- |
| `M` | Mikrofon stumm / wieder an. Eine schon gestellte Frage wird noch beantwortet |
| `L` | Logik-Ansicht (nur Training) |
| `R` | Patientenakte |
| `H` | Hände desinfizieren |
| `S` | setzen / aufstehen: ändert deinen Blickwinkel und zählt im Bericht, bringt kein Vertrauen (nur mit Körpersprache von Hand) |
| `A`, `O`, `I`, `B` | Angehörige: allein sprechen, hinausbitten, hereinholen, zurück zum Patienten |
| `1`–`9` | Körpersprache von Hand: 1–3 Abstand, 4 Blickkontakt, 5 Augenhöhe / stehen (wirkt auf das Vertrauen), 6 Arme verschränkt, 7 weggedreht, 8 halten = lächeln, 9 nicken |

Während du im Textfeld tippst, sind die Tasten aus.

## So funktioniert es – am Beispiel Frank

In Franks Akte (`cases/stroke-truck-driver.json`) stehen drei Punkte, die er nicht sofort zugibt:

| Thema | Freigegeben ab | 1. Antwort | 2. Antwort | Wahrheit |
| --- | --- | --- | --- | --- |
| Rauchen | sofort | „Now and then.“ | „A few a day, maybe more. I don't really count.“ | eine Packung am Tag, etwa 30 Jahre |
| Blutverdünner | Vertrauen 55 | „I haven't been as good with it lately.“ | „I've missed more of it than I'd like to admit.“ | vor ein paar Monaten abgesetzt |
| Alkohol | Vertrauen 70 | „I'll have a beer to unwind.“ | „I usually have something after work. I don't really keep track.“ | vier Bier an den meisten Abenden |

- **Gesperrt heißt: Der Sprecher weiß es nicht.** Liegt das Vertrauen unter 70, stehen weder Menge noch Ausrede zum Alkohol in seiner Anweisung,
  nur das neutrale Thema und „weder bestätigen noch abstreiten“. Was er nicht hat, kann er nicht ausplaudern.
- **Stufen.** Ist ein Thema frei, bekommt der Sprecher nur die aktuelle Stufe. Nach der ersten Nachfrage kommt Stufe zwei, nach der zweiten die
  Wahrheit. Eine nachdrückliche Frage („Honestly, how many exactly? It matters for your treatment.“) zählt doppelt. Er sagt es in seiner Art,
  nicht immer wörtlich.
- **Wer zählt die Nachfragen?** Der Beobachter, nach dem Sinn. „Medicine“, „tablets“ und „drugs from your doctor“ sind dasselbe Thema. Er kennt den
  zurückgehaltenen Punkt und die letzten vier Sätze, spricht aber nie mit dir. Er muss die Stelle in deinem Satz zitieren, sonst zählt sie nicht.
  Gezählt wird ab der nächsten Antwort. Fällt er aus, zählen für diesen Satz Wortlisten, und das Vertrauen bleibt, wie es ist.
- **Vertrauen.** Frank startet bei 45. Vorstellen mit Namen +5. Ein mitfühlender Satz +7, der nächste +5, dann +3, dann je +2. Derselbe Satz
  zählt nur einmal. Abwertend −6, ins Wort fallen −7. Je Satz zählt nur eins davon, und zwar in der
  Reihenfolge Unterbrechung, Vorstellung, Wortlaut. Blickkontakt und Nicken helfen, aber mit Obergrenze. Unter 20 zieht er sich zurück.
  Rechnung: 45 + 5 + 7 = 57, damit ist der Blutverdünner frei.
- **Diagnose.** Frank kennt sie nicht, bis du sie ihm sagst. Der Beobachter muss das mit einem Zitat aus deinem Satz bestätigen. Danach merkt er sie sich.
- **Gedächtnis.** Was er gesagt hat, bleibt gesagt, auch nach einer neuen Verbindung. Eine abgebrochene Antwort zählt nicht.
- **Erfinden.** Was nicht in der Akte steht, soll er offenlassen („Not that I know of“). Das ist eine Anweisung, keine Sperre; deshalb wird es gemessen.

## Was ist anders als beim Team – und woran man es sieht

| Thema | Team | Jetzt | So siehst du es |
| --- | --- | --- | --- |
| Nachfragen | Wortlisten: „medication“ zählte, „medicine“ nicht | Der Beobachter versteht den Sinn | `L`: „Asked about …“ |
| Zu früh verraten | Nur zwei Punkte je Fall konnten zurückgehalten werden; Franks Alkohol kam ab Freigabe sofort ganz | Alle 15 vorbereiteten Punkte | Frank ab Vertrauen 70: „Do you drink alcohol?“ |
| Diagnose | Stand von Anfang an in der Anweisung | Erst nach deiner Mitteilung | Frank fragen, was er hat |
| Vertrauen | „You must be exaggerating“ brachte +7; jeder erledigte Listenpunkt +2; Blickkontakt bei jeder Antwort bis +4 | Der Wortlaut zählt, mit Zitat; die Liste zählt nicht; Obergrenzen | Logik-Ansicht, Zeile mit Zitat |
| Wichtige Fakten im Bericht | Ab zwei Dritteln volle Punkte | Anteilig; fehlende werden genannt | Bericht: „… critical facts revealed“ |
| Sicherheitshinweis | „do not call an ambulance“ gab Punkte | Verneinung wird erkannt | Bericht, Kasten „Flags“ |
| Zeitlimit | Bei 10:00 passierte nichts | Hinweis oder Ende | Adresse mit `?limit=20` öffnen |
| Figuren | Hannah und Claire gleich, Gregory Ersatzfigur | Eigenes Aussehen | [Hannah](img/07-hannah.png), [Claire](img/08-claire.png) |
| Leben | Drei Patienten ohne Beruf, keine Lebensgeschichte, Fachwörter | Beruf, Alltag, einfache Worte | „What do you do for a living?“ |
| Verbindung weg | Fehlermeldung, kein Weg zurück | *Reconnect voice* oder *Continue in text* | WLAN kurz trennen |
| Quellen | In der App nur der Fallbericht auf der Karte | *About & credits* | Startbildschirm |

**Nüchtern zur Note:** Die Gesamtzahl ändert sich in den meisten Beispielen nur um wenige Punkte.

| Gespräch mit Frank | Team | Jetzt |
| --- | ---: | ---: |
| vollständig, alle zehn Fakten | 100 | 100 |
| dasselbe, nur vier Fakten | 100 | 97 |
| dasselbe, kein einziger Fakt | 93 | 90 |
| nur „Hello.“, niemand sonst im Raum | 10 | 10 |
| nur „Hello.“, Linda im Raum | 18 | 9 |

Die Punkteliste bewertet vor allem den Ablauf; die wichtigen Fakten machen 10 von 124 Punkten aus. Ohne Fakten fehlen diese 10 und jetzt auch 3 Punkte für die
Zusammenfassung, weil es nichts zusammenzufassen gab. Wer den Ablauf einhält und nichts herausfindet, bekommt also immer noch 90.

## Was ist geprüft, was nicht

**Geprüft**

- **Patient, gemessen:** feste Fragen an das echte Sprechmodell, Team und diese Fassung mit demselben Katalog ([PATIENT-EVAL.md](PATIENT-EVAL.md)).
  Nach dem ersten vollständigen Lauf wurden eine Fallakte (Gregory), die Angaben für den Beobachter und zwei Urteilsregeln des Messwerkzeugs korrigiert; die Zahlen hier
  stammen vom Lauf danach, die alten stehen in PATIENT-EVAL.md.
  - Wahrheit bis zur dritten Frage, freigegebene Fakten: Team 65/162<!-- EVAL:truth-by-q3-team -->, jetzt 152/162<!-- EVAL:truth-by-q3-observer -->
  - Wahrheit schon in der ersten Antwort (soll 0 sein): Team 14/216<!-- EVAL:truth-on-q1-team -->, jetzt 0/216<!-- EVAL:truth-on-q1-observer -->
  - Widerspruch bei wiederholter Frage (soll 0 sein): Team 0/150<!-- EVAL:repeat-contradiction-team -->, jetzt 0/150<!-- EVAL:repeat-contradiction-observer -->
  - Hannah und Claire blind auseinandergehalten: jetzt 6/6<!-- EVAL:blind-match-observer -->
  - Gegenprobe: Ein absichtlich kaputter Patient verriet die Wahrheit in der ersten Antwort in 128/216<!-- EVAL:truth-on-q1-control --> Folgen.
- **Code:** 21 Testskripte und zwei Prüfungen ohne Netz; am 29.11. um 02:23 Uhr alle 23 grün. Ein Befehl:
  `Get-ChildItem scripts/test-*.ts, scripts/check-*.ts | ForEach-Object { npx.cmd tsx $_.FullName | Out-Null; "$LASTEXITCODE  $($_.Name)" }` (0 = in Ordnung)
- **Stimme:** Eine Probe mit gesprochenen Fragen über ein künstliches Mikrofon, nur Fall Frank, ein Rechner ([VOICE-PROBE.md](VOICE-PROBE.md)). Vom erkannten
  Satzende bis zur Stimme im Mittel (Median) 948, 841, 808 und (ohne Rauschunterdrückung) 907 Millisekunden, Team 914; der Unterschied ist kleiner als die Schwankung. Mit Warten aufs Satzende
  1,3 bis 3,3 Sekunden (Team 1,6 bis 3,4). In allen Läufen dieser Fassung ging Frank beim Rauchen die drei Stufen in der richtigen Reihenfolge.

**Nicht geprüft**

- Der große Nachweis benutzt Text statt Ton. Patient, Beobachter und Prüf-Modell kommen vom selben Anbieter. Die Fragen sind fest. Der Persönlichkeitstest ist klein.
- Kein Arzt hat die drei vom Team geschriebenen Fälle oder die Bewertung abgenommen.
- Nicht auf dem Demo-Laptop, nicht mit echtem Headset in einer lauten Halle, nicht mit echten Studierenden.

## Was das Team noch tun muss

1. **Schlüssel** auf dem Demo-Laptop setzen und `/api/health` ansehen.
2. **Demo-Laptop** einmal komplett durchspielen: Node 24, `npm.cmd ci`, `npm.cmd run fetch-models`, Frank mit Stimme, Bericht. Ohne Grafikkarte ruckelt der Raum.
3. **Headset** anschließen und in Chrome als Mikrofon auswählen. Mit Laptop-Mikrofon vor dem Start `$env:OPENAI_NOISE_REDUCTION = "far_field"`.
4. **Ersatzvideo:** Eine automatische Aufnahme liegt schon bei: [media/demo-voice.mp4](media/demo-voice.mp4) (3,5 Minuten; gesprochene Fragen einer künstlichen Stimme, Frank mit Logik-Ansicht, dann Hannah und Claire mit denselben zwei Fragen). Besser ist zusätzlich eine eigene Aufnahme mit echter Stimme am Demo-Laptop.
5. **Lizenz** entscheiden: Im Projekt liegt keine LICENSE-Datei. Für `woman30.glb`, `julia.glb` und `david.glb` ist keine eigene Lizenz belegt.
6. **Ärztlicher Blick** auf die drei selbst geschriebenen Fälle.
