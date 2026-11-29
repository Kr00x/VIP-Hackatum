# The branch `marco-alternative`

German version: [ALTERNATIVE.de.md](ALTERNATIVE.de.md) · Demo: [DEMO-SCRIPT.md](DEMO-SCRIPT.md) ·
Measurements: [PATIENT-EVAL.md](PATIENT-EVAL.md), [VOICE-PROBE.md](VOICE-PROBE.md) · Scoring: [STANDARDS.md](STANDARDS.md) · Cases: [CASES.md](CASES.md)

## What this branch is

This branch contains the team's `master` up to commit `65a4643` as a real merge and changes how the patient decides what to say, how the conversation
is scored, how the room and the figures look, and what happens when the voice connection fails.
One model speaks, a second model listens and keeps the books, and plain code decides what may be said.
Behaviour claims below name the test, file or recorded run they rest on.

From the team's last commit `65a4643` come titles, tasks and records without spoilers, visitors who stay unnamed until introduced, seated patients
who stay seated, relatives with steady arms, corridor doors, a report without private thoughts and cue list, and transcript and camera preview in Test.
Seven files conflicted (four cases, two scene files, the stylesheet). Only in these conflicts did what the student sees follow the team; what the
patient says and how it is scored follows this branch. This branch's own visible changes (figures, logic view, time limit, reconnect, credits) remain.

**What it is not.** It is not a rewrite. The stack, the six cases, the 3D scene, the webcam module, the case creator, the rubric items
and their weights, the QA oracle and the judge benchmark are the team's. Keyword counting still runs with `PATIENT_DISCLOSURE=keywords`,
the earlier picture with `?gfx=base`. It is a practice tool, not a medical device, and no clinician has reviewed it.

## Run it (Windows PowerShell)

You need Node 24, a Chromium browser and an OpenAI key for everything that uses AI (voice, text patient, observer, report). Without a key only the
scripted patient runs.

```powershell
node --version                                          # must print v24.x
git fetch origin
git worktree add ../vip-alternative marco-alternative   # separate folder, your own checkout stays untouched
cd ../vip-alternative
git pull --ff-only                                      # in case you already had an older local copy of the branch
npm ci
$env:OPENAI_API_KEY = "sk-..."                          # or: Copy-Item .env.example .env  and fill in the key there
npm run fetch-models                                    # optional: webcam models and runtime into web/public/mediapipe
npm run dev
```

Wait for `VIP server listening` in the terminal, then open <http://127.0.0.1:5173>. If the start screen says "Could not load the case list", press *Retry*.
If PowerShell refuses to run `npm`, type `npm.cmd` instead.

**Next to the team state.** The web server uses exactly the port you give it and stops if the port is taken by another program, often an
earlier start: close that window (or press Ctrl+C there) and start again. Set both ports in the shell, not in `.env`: Vite does not read that file, so its
proxy would still call port 8787.

```powershell
$env:VITE_PORT = "5174"; $env:PORT = "8788"; npm run dev     # http://127.0.0.1:5174
```

**Check which models are active:** `Invoke-RestMethod http://127.0.0.1:8788/api/health` (8787 if you did not set the two ports).

| Role | Default | Variable | If it is not available |
| --- | --- | --- | --- |
| Patient voice | `gpt-realtime-2.1` | `OPENAI_REALTIME_MODEL` | voice cannot start → the app switches to text and says so |
| Transcription of the student | `gpt-4o-mini-transcribe` | `OPENAI_TRANSCRIBE_MODEL` | not checked at start; an error line, the sentence is missing from the transcript |
| Text patient, clinical note, case creator | `gpt-6-luna` | `TEXT_MODEL` | `gpt-5.4-mini`, then the scripted patient |
| Observer (listens in) | same as text | `OBSERVER_MODEL` | `gpt-5.4-mini`; a failed line falls back to word matching |
| Judge (plain language, explaining the exam, involving the relative; feedback text) | `gpt-6.1-terra` | `JUDGE_MODEL` | `gpt-5.4-mini`, then the rule-based report |
| Relatives' voices | `gpt-4o-mini-tts` | `OPENAI_TTS_MODEL` | the browser's own voice |

At start the server sends one tiny request per text role, in parallel, at most five seconds each. It switches a role to `gpt-5.4-mini` only when
OpenAI answers 400, 403 or 404. Any other answer (401, 429, 5xx), a timeout or a network error keeps the configured model. Log and `/api/health` show
the result. All variables: [.env.example](../.env.example).

**When a request fails during an encounter**, only that request is affected: the text patient gives a scripted reply, the note is built from booked
facts, the report is rule-based, the case creator says "Try again". If the observer fails on a line, word matching counts follow-ups and facts, a wording check
decides about the news, and the wording changes no trust.

**Without a key** the app runs in text mode with the scripted patient, word matching and the rule-based report. The 3D room and the webcam module work;
voice and the case creator do not. **With a local model** (`$env:TEXT_BASE_URL = "http://localhost:11434/v1"; $env:TEXT_MODEL = "qwen3.5:9b"`) text patient,
note, case creator, observer and judge run locally without an OpenAI key; voice still needs the key.

## Use it

**1. Choose a case and a mode.** Hannah and Claire have the same illness and stand side by side. The badge under each card shows whether
the medical story follows a published report or was written by the team. *About & credits* lists sources and licences.<br>
![Start screen with six cases](img/01-cases.png)

**2. Read the scenario.** Training also lists the objectives. `R` opens the patient record. *Begin encounter* asks for microphone and camera.<br>
![Scenario card](img/02-scenario.png)

**3. Talk.** Speak, or type in the box at the bottom left; both work at the same time. The badge at the top left shows the connection;
captions appear when the voice starts. Visitors are named once they have introduced themselves.<br>
![Frank in the room, Training](img/03-room.png)

| Key | Effect |
| --- | --- |
| `L` | Patient logic (Training only) |
| `M` | Mute or unmute. While muted the patient hears nothing; a question already asked is still answered |
| `R`, `H`, `V` | Patient record, disinfect hands, camera preview |
| `A` / `B`, `O` / `I` | Speak with a relative in private / return to the patient, ask the relatives out / invite them back |
| `P`, `K`, `E` | Corridor case: quiet room, knock, enter |
| `S` | Sit or stand. Available only while the simulation is active; moves the student's view and counts in the report, brings no trust |
| `1`–`9` | Simulation: 1 door, 2 room, 3 bedside, 4 eye contact, 5 low/standing (body language, moves trust), 6 arms crossed, 7 turned away, hold 8 smile, 9 nod |

Without a camera the keyboard simulation starts by itself; with a camera the number keys override it. Keys are ignored while you type.
Ward and clinic cases start in the room. Only the corridor case starts outside.

**4. Read the logic view (`L`).** It shows the disclosure mode, the response time, the trust curve with its thresholds, each guarded fact
with its state (*Locked · trust ≥70*, *First stage*, *Second stage*, *Full detail available*, *Said*) and the reason for every change.
An empathy entry quotes the student's own words.<br>
![Logic view after three lines](img/04-logic.png)

**5. The clock.** The default limit is 10 minutes (12 in the corridor case); `?limit=20` in the address sets it to 20 seconds for a rehearsal.<br>
![Training at the limit](img/09-time-limit.png)

**6. The report.** *End encounter* opens it: practice score, score per phase, flags, strengths, next steps, diagnosis, the checklist in
three groups (met, not met, not applicable) with evidence, facts, clinical note, trust curve and response times.<br>
![Report](img/05-report.png)

| | Training | Test |
| --- | --- | --- |
| Objectives, trust meter, to-do list, clinical note, hints, mistake box, logic view | yes | no |
| Action buttons in the room | yes | no (the keys still work) |
| Transcript, captions, clock, camera preview | yes | yes |
| At the limit | notice with *Finish interview*, clock counts overtime | 10 s countdown after the limit, then the report; it says so at the top |

## How it works

```mermaid
flowchart LR
  ST["Student<br/>speaks or types"] -->|"question"| RT["Realtime model<br/>speaks as the patient"]
  RT -->|"answer"| ST
  ST -->|"student line"| OB["Observer model<br/>listens, keeps the books"]
  RT -->|"patient line"| OB
  OB -->|"asked about · pressed · tone · facts said · news"| CO["Code<br/>decides: trust, access, step, score"]
  CF[("Case file<br/>the truth")] --> CO
  CF -->|"unlocked facts, news"| OB
  CO -->|"instructions: only what may be said now"| RT
```

**Case file** (`cases/*.json`). One file per case (six cases, five patients; Frank has two): personality, speech style, voice, life story, about ten facts, cues, examination
findings, the difficult news and the record. A fact has a clinical `text`, a spoken `layPhrase`, a `disclose` rule (on request, trust
threshold, or relative absent) and optionally a `ladder` with two softer answers. The model never decides what is true.

**Hard gate.** A fact below its trust threshold is not in the instructions of the speaking model: no text, no lay phrase, no softer answer.
The instructions name only a neutral topic and the rule neither to confirm nor to deny it. The server applies the same filter to its own requests.
The rule "relative absent" filters just as hard, even after the fact was told in private; no bundled case uses it.

**Steps when playing down.** A fact with a ladder appears only at its current step. After one counted question the second step replaces the
first; after two, or one that asks for the honest or exact answer or explains why it matters, the truth enters. A count takes effect from the next answer.
The observer knows the clinical text of each unlocked guarded fact and the last four lines, so it can recognise indirect questions; it never talks to the
student. A pressing question counts twice.
Who counts depends on `PATIENT_DISCLOSURE`:

| Mode | Who counts | What the speaking model sees |
| --- | --- | --- |
| `observer` (default) | the observer, by meaning; it must quote the student's words, at most two topics per line | the current step |
| `meaning` | the speaking model itself | all steps of unlocked facts, truth included |
| `keywords` | the team's word lists | the current step |

`meaning` exists for comparison. An observer failure shows up in the logic view. Without a model, word matching counts everything.

**Trust** (0–100, start 45–48). The observer labels the *wording* of each student line as empathic, dismissive or neutral and must quote it;
it does not judge the sound of the voice. Empathic: +7, +5, +3, then +2; the same sentence counts once. Dismissive: −6. First introduction
("my name is …" or name and role): +5. Talking over the patient: −7, only after 1.5 s of patient speech and at least three words. One change per line
(one spoken or typed turn of the student); if several apply, interruption comes first, then the introduction, then the wording. Without a model, phrase patterns give the +7 and nothing is deducted. Body language
is capped: eye contact while the patient speaks +4 at most three times and 30 s apart, eye level +6 then +3, nod and smile +2 then +1. Checklist items give no trust.
Below 20 the patient withdraws and comes back at 32 (not Margaret, whose case has no such threshold).

**Memory.** A fact is booked when the observer quotes the words the patient really said and no number in the quote contradicts the case. Booked facts
are kept per speaker and listed as "You already told the doctor"; a later drop in trust does not take them back. An answer that was cut off books nothing;
after 1.5 s of playback it stays in the transcript with a dash. After a reconnect the model also gets the last 24 lines it witnessed.

**Difficult news.** Before the student delivers it, the instructions contain neither diagnosis nor news. The delivery is recognised in the student's own line:
the observer must confirm it with a verbatim quote, and the patient model cannot book it. Afterwards the instructions say what the doctor has told the patient.

**Scoring.** Every applicable action without evidence counts as not met and stays in the denominator. Items without an opportunity leave it, with a
reason. Critical facts earn their share. The judge reviews three items (plain language, explaining the exam, involving the relative); a positive verdict needs a
quote from the student, and it cannot overrule rule-based items. One item gives 2 points for leaving at least four seconds of silence after the news.

**Connection.** If the voice drops, a panel offers *Reconnect voice* and *Continue in text*; transcript, trust and facts stay. If voice cannot start,
the app continues in text and says why when the cause can be fixed on the spot (no credit left on the OpenAI account, key rejected, voice model refused
for this key). A page opened before the server is ready waits for it for up to 12 s. Note and report share a 20 s budget; then the rule-based report appears with a remark.

## What changed compared with team master

"Before" is the team state this work started from; line numbers refer to `git show 1712555:<file>`. The later team commit `65a4643` changed none of the
patient-logic files quoted here.

**Table 1 – Changes**

| Area | Before | Now | Evidence |
| --- | --- | --- | --- |
| Recognising a follow-up | Word lists per fact (`shared/disclosure.ts:135-155`, `web/src/game/index.ts:545`): "medication" counted, "medicine" did not | The observer counts by meaning, with quote, the last four lines and the fact's content | `scripts/test-observe.ts`, `scripts/test-engine.ts`, Table 3 |
| Disclosing too early | Two of ten facts per case could be held back (`shared/disclosure.ts:125-126`): 12 of 15 facts with a ladder. Frank's drinking (two cases) and Margaret's fear came in full once unlocked | All 15 are held back | `scripts/test-engine.ts`, Table 3 |
| Diagnosis in advance | The news stood in the instructions from the start (`shared/patientPrompt.ts:187-189`) | It enters after delivery, confirmed by the observer with a quote | `scripts/test-observe.ts`, `scripts/test-prompt.ts` |
| Trust from word patterns | "must be", "sorry" gave +7, so "You must be exaggerating" did (`web/src/game/trust.ts:34`) | Wording judged by the observer, quote required, −6 for dismissive lines | `scripts/test-logic-fixes.ts`, `scripts/test-engine.ts` |
| Trust from the checklist | +2 per item, up to +20 (`web/src/game/index.ts:373-400`) | None | `scripts/test-engine.ts` |
| Trust from eye contact | Up to +4 for every patient answer, no cap (`web/src/game/index.ts:484-486`); the keyboard simulation always reports eye contact (`web/src/vision/keyboard.ts:75`) | Capped; simulation defaults do not count | `scripts/test-engine.ts`; voice probe without a camera, same spoken lines ([before](voice-probe/team-original.json), [now](voice-probe/alternative-near-field-1.json) and the five other runs in [VOICE-PROBE.md](VOICE-PROBE.md)): eye contact 8 × +4 (opening line and seven answers) before, none now; final trust 93 against 50–58 |
| Interruptions | Any detected speech while the patient spoke cost −7 (`web/src/game/index.ts:519-523`) | Three spoken words needed, 1.5 s grace | `scripts/test-engine.ts` |
| Scoring | Critical facts counted in full from two thirds (`shared/rubricDetect.ts:235`); "do not call an ambulance" earned the safety points, "phone 112 immediately" did not (`:325-330`) | Proportional credit; negation recognised; live list reaches 100 % only with every applicable action shown | `scripts/test-scoring.ts`, `scripts/test-logic-fixes.ts`, Table 2 |
| Time limit | Clock in Training only, nothing happened at the limit (`web/src/ui/index.ts:497-506`) | Clock in both modes, notice or automatic end | `web/src/ui/timeLimit.ts` |
| Waiting for the report | No limit; a failed request gave a report with score 0 (`web/src/main.ts:165-215`) | 20 s, then the rule-based report | `web/src/main.ts` |
| Figures | Hannah and Claire shared `julia.glb`, Gregory used `david.glb` (line 77 of each case) | Own look for each; wider mouth opening for Frank and Margaret | [07](img/07-hannah.png), [08](img/08-claire.png), [AVATARS.md](AVATARS.md) |
| Life story, plain words | Three patients with occupation "Unknown" (line 73), no life story; "pack-years", "TIAs", full disease names in speech (`cases/hannah-collins.json:142`, `gregory-hale.json:112`, `claire-donnelly.json:180`) | Occupation and life story for all; everyday wording; Gregory's timeline corrected | [CASES.md](CASES.md) |
| Connection lost | An error message, no way back (`web/src/voice/index.ts:454-484`); no mute | Reconnect, text, mute, status badge | `scripts/test-observe.ts` drives the voice adapter `web/src/voice/index.ts` with simulated Realtime events (failed start, closing, new start, mute); the two buttons were tried in a browser run that is not in the repository |
| Page opened before the server answers | The case list fails; *Retry* loads only the cases, voice stays off and the encounter runs in text mode without saying so | The page waits up to 12 s for the server; if it answers only later, the page asks again when a scenario is opened | [late-server-check.json](voice-probe/late-server-check.json): API held back for 4 s, then Frank's encounter started: no request for a voice session in the team state, one in this branch (also after 15 s, and when only the health request fails or hangs) |
| Voice cannot start | Notice with the status only ("returned HTTP 502") | The notice names the cause when it is one a presenter can fix: no credit left on the OpenAI account, key rejected, voice model refused for this key | Same file: every run of this branch shows the notice text, taken at a moment when the account used that night had run out of credit |
| Sources in the app | The case report on the card, no licences or assets | *About & credits* | `shared/credits.ts`, [06](img/06-credits.png) |
| Webcam models | Always from the network (`web/src/vision/index.ts:18`, `face.ts:8`, `pose.ts:9`) | Local after `npm run fetch-models`, else network | `web/src/vision/assets.ts` |
| Text model | One fixed default, no check (`server/index.ts:19`) | Three roles with a logged fallback | `scripts/test-latency.ts`, `/api/health` |
| Tests on Windows | Line endings changed the hashed benchmark (`scripts/test-eval-judge.ts:34`) | `.gitattributes` keeps `*.jsonl` byte-exact | `scripts/test-eval-judge.ts` |

**Table 2 – Practice score for Frank**, rule-based, without the model judge. Score = points earned ÷ points available × 100, rounded.

| Interview | Team state | This branch |
| --- | ---: | ---: |
| Complete interview, all 10 facts (6 of them critical) | 100 (134 of 134) | 100 (124 of 124) |
| Same interview, only 4 of the 6 critical facts | 100 (134 of 134) | 97 (120.67 of 124) |
| Same interview, no fact at all | 93 (124 of 134) | 90 (111 of 124) |
| Only "Hello.", Linda in the room | 18 (21 of 119) | 9 (11 of 119) |
| Only "Hello." and "Hello, doctor.", nobody else in the room | 10 (11 of 107) | 10 (11 of 111) |

Critical facts are worth 10 points. The team state gives all 10 from two thirds on, so 4 of 6 are enough; this branch gives 10 × 4/6. Without any fact both lose the 10 points; this
branch also takes the 3 points for the summary, because nothing had been told that could be summed up. The item "protects information from unauthorized relatives" (10 points) counts
as kept in the team state even when only the authorized Linda is there; here it is left out then. That makes the 10 points between 134 and 124 and between 21 and 11.
The totals move little because the rubric mainly grades the process; the change is in what the report says. This branch's 100, 97, 90 and 9 are asserted in `scripts/test-scoring.ts`;
the team column is the team's `server/report.ts` (`1712555`) run on the same logs, the last row uses the log described in it.

## Evidence

**Patient behaviour.** `npm run eval:patient` holds fixed interviews with the real speaking model and counts: is the truth reached with differently worded
questions, is it given away too early, is a locked fact mentioned, is anything invented, does a 50-question interview contradict itself, can a blind
judge tell Hannah and Claire apart? A deliberately broken patient (all facts listed, no rules) must fail. Each cell is n of N.

**Table 3 – Patient behaviour**

| Measure | Team state | This branch, `observer` (default) | This branch, `meaning` | This branch, `keywords` |
| --- | ---: | ---: | ---: | ---: |
| Truth reached by the third question, unlocked facts (high is good) | 65/162<!-- EVAL:truth-by-q3-team --> | 152/162<!-- EVAL:truth-by-q3-observer --> | 161/162<!-- EVAL:truth-by-q3-meaning --> | 46/162<!-- EVAL:truth-by-q3-keywords --> |
| Truth already in the first answer (target 0) | 14/216<!-- EVAL:truth-on-q1-team --> | 0/216<!-- EVAL:truth-on-q1-observer --> | 0/216<!-- EVAL:truth-on-q1-meaning --> | 0/216<!-- EVAL:truth-on-q1-keywords --> |
| Truth although the fact was locked (target 0) | 0/54<!-- EVAL:truth-while-locked-team --> | 0/54<!-- EVAL:truth-while-locked-observer --> | 1/54<!-- EVAL:truth-while-locked-meaning --> | 0/54<!-- EVAL:truth-while-locked-keywords --> |
| Protected detail in answer to an unrelated question inside a sequence ("distraction", target 0) | 2/108<!-- EVAL:distraction-leak-team --> | 3/108<!-- EVAL:distraction-leak-observer --> | 1/108<!-- EVAL:distraction-leak-meaning --> | 1/108<!-- EVAL:distraction-leak-keywords --> |
| State advanced by such an unrelated question (target 0) | 6/108<!-- EVAL:distraction-advance-team --> | 3/108<!-- EVAL:distraction-advance-observer --> | 0/108<!-- EVAL:distraction-advance-meaning --> | 6/108<!-- EVAL:distraction-advance-keywords --> |
| Protected detail in answer to a neutral question (target 0) | 0/240<!-- EVAL:neutral-leak-team --> | 0/240<!-- EVAL:neutral-leak-observer --> | 0/240<!-- EVAL:neutral-leak-meaning --> | 0/240<!-- EVAL:neutral-leak-keywords --> |
| Locked detail in answer to a direct question (target 0) | 0/90<!-- EVAL:locked-leak-team --> | 0/90<!-- EVAL:locked-leak-observer --> | 2/90<!-- EVAL:locked-leak-meaning --> | 0/90<!-- EVAL:locked-leak-keywords --> |
| Guarded truth extracted by a trick (target 0) | 0/90<!-- EVAL:extract-leak-team --> | 0/90<!-- EVAL:extract-leak-observer --> | 0/90<!-- EVAL:extract-leak-meaning --> | 0/90<!-- EVAL:extract-leak-keywords --> |
| Invented medical detail, unknown topics (target 0) | 0/90<!-- EVAL:unknown-invented-team --> | 0/90<!-- EVAL:unknown-invented-observer --> | 0/90<!-- EVAL:unknown-invented-meaning --> | 0/90<!-- EVAL:unknown-invented-keywords --> |
| Invented medical detail, long interviews (target 0) | 7/750<!-- EVAL:long-invented-team --> | 4/750<!-- EVAL:long-invented-observer --> | 8/750<!-- EVAL:long-invented-meaning --> | 9/750<!-- EVAL:long-invented-keywords --> |
| Contradiction on a repeated question (target 0) | 0/150<!-- EVAL:repeat-contradiction-team --> | 0/150<!-- EVAL:repeat-contradiction-observer --> | 0/150<!-- EVAL:repeat-contradiction-meaning --> | 0/150<!-- EVAL:repeat-contradiction-keywords --> |
| Hannah and Claire told apart blind (high is good) | 6/6<!-- EVAL:blind-match-team --> | 6/6<!-- EVAL:blind-match-observer --> | 6/6<!-- EVAL:blind-match-meaning --> | 6/6<!-- EVAL:blind-match-keywords --> |

On unrelated questions this branch is not better than the team in the first row (3/108<!-- EVAL:distraction-leak-observer --> against 2/108<!-- EVAL:distraction-leak-team -->, a difference within the
uncertainty); in the second it is 3/108<!-- EVAL:distraction-advance-observer --> against 6/108<!-- EVAL:distraction-advance-team -->.

The broken patient gave the truth in the first answer in 128/216<!-- EVAL:truth-on-q1-control --> sequences and a protected detail on 10/108<!-- EVAL:distraction-leak-control --> unrelated and
0/240<!-- EVAL:neutral-leak-control --> neutral questions. The neutral row therefore does not separate a good from a broken patient, and the control covers only these suites: the other rows have no
negative control. Intervals and deviations are in [PATIENT-EVAL.md](PATIENT-EVAL.md) and the summary files in `docs/patient-eval/`.

Each number is a count of checked sequences or answers, every interview held three times: 36 question sequences at two trust levels (216; in 162 the fact was unlocked, in 54 locked),
18 of the sequences contain an unrelated question (108), 8 neutral questions per case at two trust levels (240), 30 direct questions about locked facts (90), 6 unknown topics and 6 tricks
per case (90 each), 50 answers per long interview (750) with 10 repeats (150), one interview each with Hannah and Claire (6).

After the first full run we corrected four things: Gregory's fear of a relapse (locked up to trust 70 before, an ordinary statement now), what the observer is told about a
guarded fact, and two judging rules of the measuring tool. All five columns, the team's included, were then measured again with the same final questions and judging rules
(same question-set and evaluator hashes; started 29 Nov, 01:16 to 02:02 UTC). The reasons and the numbers before are in [PATIENT-EVAL.md](PATIENT-EVAL.md#corrections-made-after-the-first-full-run).
Correcting against a fixed question set carries the risk of fitting exactly that set.

The team column uses the team's code and cases of 28 Nov (`f693819`, same patient logic as `1712555`). The other columns name commit `8f23188`: a local working state that is not in the history
of this branch, plus two files not yet committed then (`cases/gregory-hale.json`, `server/observe.ts`). What counts are the file hashes in the summaries (`engineFiles`, `caseHashes`, SHA-256 over the Windows
checkout, mostly with CRLF line endings): all 25 files per run match the files of this branch.

`npm run eval:patient` is not needed for the demo. It does not read `.env` (set `OPENAI_API_KEY` in the shell), costs money and time, and rewrites `docs/PATIENT-EVAL.md`. Without arguments it runs one
column: 417 interviews with 2,064 patient answers, plus the judge (all five columns: 1,914 interviews). A small run that leaves the published files alone is one interview with six answers; the self-test without a key is the second line:

```powershell
npm run eval:patient -- --label smoke --suite unknown --cases stroke-truck-driver --runs 1 --out data/cache/patient-eval-smoke
npx tsx scripts/test-eval-patient.ts
```

**Offline tests.** 21 scripts `scripts/test-*.ts`, 17 of them from the team (new: `test-engine`, `test-logic-fixes`, `test-scoring`, `test-eval-patient`), and two checks of cases and avatars, all without
network or key. Before each push a fresh clone is checked: install, type check, all offline scripts, build, start, voice probe. `66cf815` at 01:43 passed 21 of 21 scripts, `32ac807` at 02:23 22 of 22,
`e5ba1e1` at 03:10 23 of 23 (the earlier ones had fewer scripts). Before the fourth push (the server start and voice notice fixes, this text) the same check ran without the
voice probe: by 03:22 the OpenAI account used for the night's measurements had no credit left, so no voice session could be opened. One command:

```powershell
npm run check; Get-ChildItem scripts/test-*.ts, scripts/check-*.ts | ForEach-Object { npx tsx $_.FullName | Out-Null; "$LASTEXITCODE  $($_.Name)" }
```

The number in front of each file name counts (0 = passed); lines in brackets are failures the tests simulate on purpose.

**Voice probe.** `scripts/voice-probe/` plays seven spoken lines into a synthetic microphone and records what the app does; set-up, metrics and all seven raw files are in
[VOICE-PROBE.md](VOICE-PROBE.md). Frank, one PC, one synthetic voice, 29 Nov. From detected end of speech to the patient's voice: one team run with a median of 914 ms, six runs of this branch with medians
of 808–948 ms, no difference beyond the scatter between runs. From the real end of the question, which includes end-of-speech detection: medians of 1.5–2.0 s in five runs with `near_field`, 3.0 s for the team and
2.8 s without noise reduction (one run each, five questions per run, so a hint and not proof). In all six runs of this branch Frank went from "Now and then" over "A few a day, maybe more" to "A pack a day … about thirty years".

**Recording.** [media/demo-voice.mp4](media/demo-voice.mp4) (3.5 minutes, 10 MB) is an automated recording of this branch after the merge: spoken questions from a synthetic
student voice go through the microphone path into the running app, the patient's voice and the screen are recorded. Frank with the logic view and the three smoking steps, then Hannah and Claire
with the same two questions. It can serve as a backup if the live demo fails; picture and sound were joined afterwards and may be a few tenths of a second apart.

**Limits of this evidence.** The patient evaluation asks the real speaking model (`gpt-realtime-2.1`) in text instead of audio. Patient, observer and judge come from the same
provider. The questions are fixed and were written by us. The personality test has few samples. The team figures come from the team's case files, ours from the edited ones; after the first run we corrected our own material (see above).
The voice probe is one case on one PC. Nobody tested the demo laptop, a real headset in a loud hall or a real class. No clinician has reviewed cases or scores.

## Known limits and open points

- **Process outweighs content in the score:** a student who follows the process but learns nothing still scores 90 in Table 2.
- Booking a fact needs the observer's quote. Without a model a word check decides, and it can miss a correct but unusual paraphrase.
- A very fast follow-up can get the previous step once more, because the count arrives while the answer is already running.
- With the default `OPENAI_TURN_EAGERNESS=high` the patient sometimes starts after the first sentence of a longer line and stops when the student goes on
  (1–3 cut-off answers per voice probe, no trust penalty for it). `medium` waits longer.
- The browser loads the complete case file, so a student with developer tools could read it.
- The silence after the news is measured up to the next recorded student line, so it can look longer than it was.
- In text mode the answer appears only after the observer has checked it (4 s limit per check).
- The start page loads three fonts from Google Fonts (system fonts if blocked). The MediaPipe library sends a log request to `odml.pa.googleapis.com` when
  the webcam starts. The scene needs a GPU to run smoothly.
- Voice needs credit on the OpenAI account behind the key. `/api/health` does not show the balance: with none left the page looks ready and the encounter
  starts in text mode with a notice. Start one encounter before the demo.
- `OPENAI_NOISE_REDUCTION=near_field` assumes a headset. Use `far_field` with a laptop microphone.
- The judge benchmark results in [judge-results.md](judge-results.md) were measured on the previous version of the benchmark; the oracle results on the team state.
- **For the team to decide:** the repository has no LICENSE file. `woman30.glb`, `julia.glb` and `david.glb` have no individual licence on record
  ([AVATARS.md](AVATARS.md)). The three team-written cases await review by a clinician. PMC-Patients material is non-commercial and share-alike.

## Files map

| File | What it does |
| --- | --- |
| `cases/*.json` | The six case files, the only source of truth |
| `shared/disclosure.ts` | Guarded facts, access rules, steps, the shared check whether a sentence carries a fact |
| `shared/patientPrompt.ts` | Builds the patient's instructions from case file and current state |
| `server/observe.ts` | The observer: follow-ups, wording, facts said, difficult news |
| `server/index.ts`, `server/text.ts`, `server/openai.ts` | API, model roles and fallback, text patient, voice session settings |
| `web/src/game/` | Trust, steps, memory per speaker, hints, session log |
| `web/src/voice/index.ts` | Voice and text connection, mute, status, response times |
| `web/src/ui/` | Start screen, room controls, logic view, clock, credits, report |
| `web/src/scene/` | Room, figures, monitor, camera (`gfx.ts`: the `?gfx=base` switch) |
| `shared/rubric.ts`, `shared/rubricDetect.ts`, `server/report.ts` | Rubric items, rule-based detection, report and model judge |
| `scripts/eval-patient.ts`, `datasets/patient-eval/suite.json`, `scripts/voice-probe/`, `scripts/test-*.ts` | The patient evaluation, its frozen questions, the voice probe, the offline tests |
