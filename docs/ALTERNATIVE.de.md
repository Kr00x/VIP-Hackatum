# Der virtuelle Patient im Zweig `marco-alternative`

Für Leser, die diesen Zweig noch nicht kennen. Englische Hauptfassung mit allen Belegen: [ALTERNATIVE.md](ALTERNATIVE.md) · Ablauf der Vorführung: [DEMO-SCRIPT.md](DEMO-SCRIPT.md) ·
Messung des Patienten: [PATIENT-EVAL.md](PATIENT-EVAL.md) · Messung der Stimme: [VOICE-PROBE.md](VOICE-PROBE.md)

## Was ist das?

```text
      DU  (sprichst ins Mikrofon oder tippst)
       │ Frage                              ▲ Antwort mit Stimme
       ▼                                    │
  ┌─────────────────────────────────────────────────┐
  │ 1  SPRECHER   KI-Modell, spielt den Patienten   │◀──────────────┐
  └─────────────────────────────────────────────────┘               │ Anweisung: nur das,
       │ Frage und Antwort                                          │ was jetzt gesagt werden darf
       ▼                                                            │
  ┌──────────────────────┐  Notizen   ┌───────────────────────────────┐        ┌──────────────┐
  │ 2  BEOBACHTER        │ ─────────▶ │ 3  CODE   feste Regeln        │ ◀───── │ 4  FALLAKTE  │
  │ zweites KI-Modell,   │            │ Vertrauen, Freigabe, Stufen,  │        │ die Wahrheit │
  │ hört mit, führt Buch │            │ Note                          │        └──────┬───────┘
  └──────────────────────┘            └───────────────────────────────┘               │
       ▲                       freigegebene Punkte                                    │
       └──────────────────────────────────────────────────────────────────────────────┘
```

Es ist das Programm des Teams mit einer anderen Patienten-Logik. Ein KI-Modell spricht. Ein zweites hört mit und schreibt auf. Einfache,
nachlesbare Regeln im Code entscheiden, was der Patient sagen darf. Dazu kommen eine nüchternere Bewertung, ein Zeitlimit, eigene Figuren,
ein Stummschalter und ein Weg zurück, wenn die Verbindung abreißt.

Es ist kein Neubau. „Zweig“ heißt: eine eigene Fassung neben der des Teams; die Fassung des Teams bleibt unberührt. Enthalten ist der Stand des Teams bis
`65a4643` (Titel und Akte verraten nichts mehr, Besucher bleiben namenlos, bis sie sich vorstellen, sitzende Patienten bleiben sitzen). Beim Einmischen widersprachen
sich sieben Dateien. Nur dort galt: Was du siehst, wie beim Team; was der Patient sagt und wie bewertet wird, wie in diesem Zweig. Die sichtbaren eigenen Änderungen
(Figuren, Logik-Ansicht, Zeitlimit, neu verbinden, Quellen) stehen daneben.
Es gibt sechs feste Fälle mit fünf Patienten (Frank zweimal), alle vom Team angelegt: drei selbst geschrieben (Frank zweimal, Margaret), drei nach veröffentlichten
Fallberichten (Hannah, Claire, Gregory). Die App ist auf Englisch, weil die Aufgabe einen englisch sprechenden Patienten verlangt.

## So startest du es

Du brauchst **Node 24** (das Programm, das die App ausführt), **Chrome** und einen **OpenAI-Schlüssel** für alles mit KI (Stimme, getippter Patient, Beobachter,
Bericht). Ohne Schlüssel läuft nur der einfache Patient nach festem Skript.

Einmalig: den Zweig in einen eigenen Ordner laden. Das ändert nichts am Ordner des Teams.

```powershell
git clone -b marco-alternative https://github.com/Kr00x/VIP-Hackatum.git vip-alternative
cd vip-alternative
git pull --ff-only               # nur nötig, wenn du den Ordner schon hattest: holt den neuesten Stand
npm.cmd ci                       # lädt die benötigten Bausteine
npm.cmd run fetch-models         # optional: Webcam-Modelle auf die Platte holen
```

Jedes Mal, in PowerShell im Projektordner:

```powershell
node --version                   # muss mit v24 anfangen
$env:OPENAI_API_KEY = "sk-..."   # dein Schlüssel, gilt nur für dieses Fenster
$env:VITE_PORT = "5174"          # Port (Nummer) der Seite
$env:PORT = "8788"               # Port des Servers dahinter
npm.cmd run dev
```

Warte, bis im Fenster `VIP server listening` steht, dann <http://127.0.0.1:5174> öffnen. Steht dort „Could not load the case list“, *Retry* drücken. Beenden: im Fenster
`Strg+C`. Mit diesen zwei Ports läuft es neben der Fassung des Teams (dort 5173 und 8787). Kommt „Port 5174 is already in use“, belegt ein anderes Programm den Port, oft ein
früherer Start: das alte Fenster schließen oder dort `Strg+C` drücken, dann neu starten.

**Welche Modelle laufen?** Die Adresse <http://127.0.0.1:8788/api/health> zeigt es. Normal ist: Stimme `gpt-realtime-2.1`, Beobachter `gpt-6-luna`,
Bericht `gpt-6.1-terra`. Darf der Schlüssel eines der Textmodelle nicht benutzen, nimmt der Server von selbst `gpt-5.4-mini`.

**Ohne Schlüssel** läuft die App auch: getippt, mit einem einfachen Patienten nach festem Skript, ohne Stimme, mit einem Bericht nach festen Regeln.

## So bedienst du es

1. **Fall wählen.** Hannah und Claire haben dieselbe Krankheit, sind aber zwei verschiedene Menschen. *Training* zeigt Hilfen, *Test* nicht.<br>
   ![Startbildschirm](img/01-cases.png)

2. **Aufgabe lesen**, dann *Begin encounter*. Der Browser fragt nach Mikrofon und Kamera. Ohne Kamera geht es auch.
3. **Reden oder tippen.** Beides geht gleichzeitig. Links oben steht, ob die Stimme verbunden ist. Der Untertitel erscheint, sobald der Patient spricht.<br>
   ![Frank im Raum](img/03-room.png)

4. **`L` drücken: die Logik-Ansicht.** Sie zeigt Vertrauen, jeden zurückgehaltenen Punkt und warum sich etwas geändert hat.<br>
   ![Logik-Ansicht](img/04-logic.png)

5. **Zeit.** Das Limit ist 10 Minuten (im Flur-Fall 12). Ist es erreicht, kommt im Training ein Hinweis; im Test endet das Gespräch 10 Sekunden danach von selbst.
6. ***End encounter*** öffnet den Bericht: Punkte, was gut war, was fehlte, mit Belegen aus dem Gespräch.<br>
   ![Bericht](img/05-report.png)

| Taste | Wirkung |
| --- | --- |
| `M` | Mikrofon stumm / wieder an. Eine schon gestellte Frage wird noch beantwortet |
| `L` | Logik-Ansicht (nur Training) |
| `R` | Patientenakte |
| `H` | Hände desinfizieren |
| `S` | setzen / aufstehen. Gibt es nur, solange die Körpersprache von Hand läuft; ändert deinen Blickwinkel und zählt im Bericht, bringt kein Vertrauen |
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
  Wahrheit. Eine nachdrückliche Frage („Honestly, how many exactly? It matters for your treatment.“) zählt wie zwei Nachfragen. Er sagt es in seiner Art,
  nicht immer wörtlich.
- **Wer zählt die Nachfragen?** Der Beobachter, nach dem Sinn. „Medicine“, „tablets“ und „drugs from your doctor“ sind dasselbe Thema. Er kennt
  die freigegebenen zurückgehaltenen Punkte und die letzten vier Beiträge, spricht aber nie mit dir. Er muss die Stelle in deinem Beitrag zitieren, sonst zählt sie
  nicht. Was er zählt, wirkt ab der nächsten Antwort. Fällt er aus, zählen für diesen Beitrag Wortlisten, und das Vertrauen bleibt, wie es ist.
- **Vertrauen.** Frank startet bei 45. Vorstellen mit Namen +5. Ein mitfühlender Beitrag +7, der nächste +5, dann +3, dann je +2. Derselbe Wortlaut
  zählt nur einmal. Abwertend −6, ins Wort fallen −7. Je Beitrag (einmal sprechen oder einmal absenden) zählt nur eins davon,
  und zwar in der Reihenfolge Unterbrechung, Vorstellung, Wortlaut. Blickkontakt und Nicken helfen, aber mit Obergrenze. Unter 20 zieht er sich zurück.
  Rechnung mit zwei Beiträgen: 45 + 5 + 7 = 57, damit ist der Blutverdünner frei.
- **Diagnose.** Frank kennt sie nicht, bis du sie ihm sagst. Der Beobachter muss das mit einem Zitat aus deinem Beitrag bestätigen. Danach merkt er sie sich.
- **Gedächtnis.** Was er gesagt hat, bleibt gesagt, auch nach einer neuen Verbindung. Eine abgebrochene Antwort zählt nicht.
- **Erfinden.** Was nicht in der Akte steht, soll er offenlassen („Not that I know of“). Das ist eine Anweisung, keine Sperre; deshalb wird es gemessen: erfundene
  medizinische Einzelheiten bei unbekannten Themen Team 0/90<!-- EVAL:unknown-invented-team -->, jetzt 0/90<!-- EVAL:unknown-invented-observer -->, in langen Gesprächen Team 7/750<!-- EVAL:long-invented-team -->, jetzt 4/750<!-- EVAL:long-invented-observer -->.

## Was ist anders als beim Team – und woran man es sieht

| Thema | Team | Jetzt | So siehst du es |
| --- | --- | --- | --- |
| Nachfragen | Wortlisten: „medication“ zählte, „medicine“ nicht | Der Beobachter versteht den Sinn | `L`: „Asked about …“ |
| Zu früh verraten | Nur zwei Punkte je Fall konnten zurückgehalten werden; Franks Alkohol kam ab Freigabe sofort ganz | Alle 15 vorbereiteten Punkte | Frank ab Vertrauen 70: „Do you drink alcohol?“ |
| Diagnose | Stand von Anfang an in der Anweisung | Erst nach deiner Mitteilung | Frank fragen, was er hat |
| Vertrauen | „You must be exaggerating“ brachte +7; jeder erledigte Listenpunkt +2; Blickkontakt bei jeder Antwort bis +4 | Der Wortlaut zählt, mit Zitat; die Liste zählt nicht; Obergrenzen | Logik-Ansicht, Zeile mit Zitat |
| Wichtige (kritische) Fakten im Bericht, bei Frank 6 von 10 | Ab zwei Dritteln (4 von 6) volle Punkte | Anteilig; fehlende werden genannt | Bericht: „… critical facts revealed“ |
| Sicherheitshinweis | „do not call an ambulance“ gab Punkte | Verneinung wird erkannt | Bericht, Kasten „Flags“ |
| Zeitlimit | Bei 10:00 passierte nichts | Hinweis oder Ende | Adresse mit `?limit=20` (Sekunden) öffnen |
| Figuren | Hannah und Claire gleich, Gregory Ersatzfigur | Eigenes Aussehen | [Hannah](img/07-hannah.png), [Claire](img/08-claire.png) |
| Leben | Drei Patienten ohne Beruf, keine Lebensgeschichte, Fachwörter | Beruf, Alltag, einfache Worte | „What do you do for a living?“ |
| Verbindung weg | Fehlermeldung, kein Weg zurück | *Reconnect voice* oder *Continue in text* | WLAN kurz trennen |
| Seite zu früh geöffnet | Fallliste lädt nicht; *Retry* holt nur die Fälle, das Gespräch läuft ohne Hinweis im Textmodus | Seite wartet bis zu 12 Sekunden auf den Server; antwortet er erst später, fragt sie beim Öffnen des Szenarios noch einmal | Seite sofort nach `npm.cmd run dev` öffnen ([Messung](voice-probe/late-server-check.json)) |
| Stimme startet nicht | Hinweis nur mit „HTTP 502“ | Hinweis nennt den Grund, wenn man ihn beheben kann: kein Guthaben auf dem OpenAI-Konto, Schlüssel abgelehnt, Schlüssel darf das Stimmmodell nicht nutzen | Hinweis links im Gespräch |
| Quellen | In der App nur der Fallbericht auf der Karte | *About & credits* | Startbildschirm |

**Nüchtern zur Note:** Die Gesamtzahl ändert sich in den meisten Beispielen nur um wenige Punkte. Note = erreichte Punkte ÷ mögliche Punkte × 100, gerundet (nach festen
Regeln, ohne Prüf-Modell).

| Gespräch mit Frank | Team | Jetzt |
| --- | ---: | ---: |
| vollständig, alle 10 Fakten (6 davon wichtig) | 100 (134 von 134) | 100 (124 von 124) |
| dasselbe, nur 4 der 6 wichtigen Fakten | 100 (134 von 134) | 97 (120,67 von 124) |
| dasselbe, kein einziger Fakt | 93 (124 von 134) | 90 (111 von 124) |
| nur „Hello.“, Linda im Raum | 18 (21 von 119) | 9 (11 von 119) |
| nur „Hello.“ und „Hello, doctor.“, niemand sonst im Raum | 10 (11 von 107) | 10 (11 von 111) |

Die wichtigen Fakten sind 10 Punkte wert. Beim Team gibt es alle 10 ab zwei Dritteln, 4 von 6 reichen also; jetzt gibt es 10 × 4/6. Ohne Fakten fehlen in beiden die 10 Punkte, jetzt
auch 3 für die Zusammenfassung, weil es nichts zusammenzufassen gab. Der Punkt „schützt Informationen vor unbefugten Angehörigen“ (10 Punkte) zählt beim Team als eingehalten, auch
wenn nur die befugte Linda da ist; hier fällt er dann weg. Das sind die 10 Punkte zwischen 134 und 124 und zwischen 21 und 11. Die Punkteliste bewertet vor allem den
Ablauf: Wer ihn einhält und nichts herausfindet, bekommt immer noch 90. Die Werte 100, 97, 90 und 9 prüft `scripts/test-scoring.ts`; die Spalte „Team“ ist dessen `server/report.ts` (`1712555`) mit
denselben Protokollen, die letzte Zeile mit dem dort genannten.

## Was ist geprüft, was nicht

**Geprüft**

- **Patient, gemessen:** feste Fragen an das echte Sprechmodell (hier mit Text statt Ton gefragt), Team und diese Fassung mit demselben Katalog ([PATIENT-EVAL.md](PATIENT-EVAL.md)).
  - Wahrheit bis zur dritten Frage, freigegebene Fakten: Team 65/162<!-- EVAL:truth-by-q3-team -->, jetzt 152/162<!-- EVAL:truth-by-q3-observer -->
  - Wahrheit schon in der ersten Antwort (soll 0 sein): Team 14/216<!-- EVAL:truth-on-q1-team -->, jetzt 0/216<!-- EVAL:truth-on-q1-observer -->
  - Geschützte Einzelheit auf eine themenfremde Zwischenfrage (soll 0 sein): Team 2/108<!-- EVAL:distraction-leak-team -->, jetzt 3/108<!-- EVAL:distraction-leak-observer -->; nicht besser als das Team, der Unterschied liegt in der Unsicherheit
  - Stand weitergezählt durch eine solche Zwischenfrage (soll 0 sein): Team 6/108<!-- EVAL:distraction-advance-team -->, jetzt 3/108<!-- EVAL:distraction-advance-observer -->
  - Widerspruch bei wiederholter Frage (soll 0 sein): Team 0/150<!-- EVAL:repeat-contradiction-team -->, jetzt 0/150<!-- EVAL:repeat-contradiction-observer -->
  - Hannah und Claire von einem Prüf-Modell blind auseinandergehalten: Team 6/6<!-- EVAL:blind-match-team -->, jetzt 6/6<!-- EVAL:blind-match-observer -->
  - Gegenprobe: Ein absichtlich kaputter Patient verriet die Wahrheit in der ersten Antwort in 128/216<!-- EVAL:truth-on-q1-control --> Folgen und eine geschützte Einzelheit auf 10/108<!-- EVAL:distraction-leak-control --> Zwischenfragen,
    aber auf 0/240<!-- EVAL:neutral-leak-control --> neutrale Fragen: Diese Zeile trennt also nicht. Für Widersprüche, Sperren und Persönlichkeit gibt es keine Gegenprobe.
  - Was die Nenner bedeuten (alles dreimal geführt): 36 Fragefolgen bei zwei Vertrauenswerten = 216, davon 162 mit freigegebenem Fakt; 18 Folgen mit Zwischenfrage = 108; 10 Wiederholungsfragen
    in fünf langen Gesprächen = 150; je ein Gespräch mit Hannah und Claire = 6.
  - Nach dem ersten vollständigen Lauf wurden eine Fallakte (Gregory), die Angaben für den Beobachter und zwei Urteilsregeln des Messwerkzeugs korrigiert. Danach wurden **alle fünf Spalten,
    auch das Team**, mit demselben endgültigen Katalog und denselben Regeln neu gemessen (Start 29.11., 01:16 bis 02:02 UTC); die alten Zahlen stehen in PATIENT-EVAL.md. Nachbessern an einem festen
    Katalog trägt das Risiko, genau auf diesen Katalog zu passen.
  - Die Läufe nennen als Stand `8f23188`, einen lokalen Arbeitsstand, der nicht in der Historie dieses Zweigs liegt, plus zwei damals nicht gespeicherte Dateien (`cases/gregory-hale.json`,
    `server/observe.ts`). Maßgeblich sind die Prüfsummen der Dateien in den Ergebnisdateien (über den Windows-Stand, meist mit CRLF-Zeilenenden): Alle 25 je Lauf stimmen mit diesem Zweig überein.
  - `npm run eval:patient` brauchst du für die Vorführung nicht: liest keine `.env`, kostet Geld und Zeit (ohne Angaben 417 Gespräche mit 2.064 Antworten; alle fünf Spalten 1.914 Gespräche) und
    schreibt `docs/PATIENT-EVAL.md` neu. Der Selbsttest ohne Schlüssel ist `npx.cmd tsx scripts/test-eval-patient.ts`; ein kleiner Aufruf steht in [ALTERNATIVE.md](ALTERNATIVE.md#evidence).
- **Code:** 21 Testskripte (17 davon vom Team) und zwei Prüfungen ohne Netz. Vor jedem Hochladen wird ein frischer Abzug geprüft: `66cf815` um 01:43 Uhr 21 von 21 Skripten, `32ac807` um 02:23 Uhr
  22 von 22, `e5ba1e1` um 03:10 Uhr 23 von 23 (die früheren hatten weniger Skripte). Vor dem vierten Hochladen (Korrekturen zum Serverstart und zum Stimm-Hinweis, dieser Text) lief dieselbe Prüfung ohne
  die Sprach-Probe: Ab 03:22 Uhr hatte das OpenAI-Konto, mit dem in der Nacht gemessen wurde, kein Guthaben mehr, eine Sprach-Sitzung ließ sich nicht mehr öffnen. Ein Befehl:
  `Get-ChildItem scripts/test-*.ts, scripts/check-*.ts | ForEach-Object { npx.cmd tsx $_.FullName | Out-Null; "$LASTEXITCODE  $($_.Name)" }` (0 = in Ordnung)
- **Stimme:** Eine Probe mit gesprochenen Fragen über ein künstliches Mikrofon, nur Fall Frank, ein Rechner ([VOICE-PROBE.md](VOICE-PROBE.md)). Vom erkannten Satzende bis zur Stimme: Team ein Lauf
  mit 914 Millisekunden im Median, dieser Zweig sechs Läufe mit 808–948, kein Unterschied über die Streuung der Läufe hinaus. Vom echten Frageende (mit Erkennung des Satzendes): im Median 1,5–2,0 Sekunden
  in fünf Läufen mit `near_field`, 3,0 beim Team und 2,8 ohne Rauschunterdrückung (je ein Lauf, fünf Fragen je Lauf: ein Hinweis, kein Beleg). In allen sechs Läufen dieses Zweigs ging Frank beim Rauchen die
  drei Stufen in der richtigen Reihenfolge; das Rauchen ist von Anfang an freigegeben, die Vertrauensgrenze prüft die Probe also nicht.

**Nicht geprüft**

- Der große Nachweis fragt das Sprechmodell mit Text statt Ton. Patient, Beobachter und Prüf-Modell kommen vom selben Anbieter. Die Fragen sind fest. Der Persönlichkeitstest ist klein.
- Kein Arzt hat die drei vom Team geschriebenen Fälle oder die Bewertung abgenommen.
- Nicht auf dem Demo-Laptop, nicht mit echtem Headset in einer lauten Halle, nicht mit echten Studierenden.

## Was das Team noch tun muss

1. **Schlüssel** auf dem Demo-Laptop setzen und `/api/health` ansehen. **Guthaben prüfen:** `/api/health` zeigt es nicht. Ohne Guthaben sieht alles bereit aus, und das Gespräch startet
   im Textmodus mit dem Hinweis „the OpenAI account has no credits left“. Deshalb vor der Vorführung ein Gespräch starten: Oben links muss *Voice live* stehen.
2. **Demo-Laptop** einmal komplett durchspielen: Node 24, `npm.cmd ci`, `npm.cmd run fetch-models`, Frank mit Stimme, Bericht. Ohne Grafikkarte ruckelt der Raum.
3. **Headset** anschließen und in Chrome als Mikrofon auswählen. Mit Laptop-Mikrofon vor dem Start `$env:OPENAI_NOISE_REDUCTION = "far_field"`.
4. **Ersatzvideo:** Eine automatische Aufnahme liegt schon bei: [media/demo-voice.mp4](media/demo-voice.mp4) (3,5 Minuten; gesprochene Fragen einer künstlichen Stimme, Frank mit Logik-Ansicht, dann Hannah und Claire mit denselben zwei Fragen). Besser ist zusätzlich eine eigene Aufnahme mit echter Stimme am Demo-Laptop.
5. **Lizenz** entscheiden: Im Projekt liegt keine LICENSE-Datei. Für `woman30.glb`, `julia.glb` und `david.glb` ist keine eigene Lizenz belegt.
6. **Ärztlicher Blick** auf die drei selbst geschriebenen Fälle.
