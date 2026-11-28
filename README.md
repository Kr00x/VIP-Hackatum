# VIP – Virtual Interview Patient

*Real patients don't just listen. They watch.*

A virtual neurology patient in a 3D hospital room who reacts to **what you say and how you behave**. Your body language (where you stand, whether you sit down at eye level, whether you look at the patient) and your words (introducing yourself, empathy, no jargon, no judgement) change how much the patient trusts you, and that decides what they tell you.

Built for the Avelios challenge at HackaTUM 2026.

---

## Quick start

```bash
npm install
cp .env.example .env        # put the OpenAI key from Avelios into OPENAI_API_KEY
npm run fetch-models        # optional: vendors the MediaPipe face model (otherwise loaded from Google at runtime)
npm start                   # → http://localhost:3000  (use Chrome)
```

Without a key the app still runs with the **offline patient** (keyword-based, same trust mechanic). With a key you get the **Voice AI** patient (OpenAI Realtime, speech-to-speech) and the **Text AI** patient.

**Controls:** `1` door · `2` bedside · `3` sit down · `R` patient record · `D` simulate body language (fallback if the webcam fails) · `Enter` focus the text box.

Use a headset in the venue. The webcam tracking runs entirely in the browser, so the video never leaves the laptop.

---

## What it does

| Feature | Where |
|---|---|
| Voice patient (speech in/out, interruptions, lip-sync avatar) | `public/js/realtime.js`, `public/js/room.js` |
| **Gated disclosure:** sensitive facts are not in the prompt. The model must call `recall(topic)`, and the engine decides from the trust score whether the patient shares or stays guarded | `shared/engine.js` |
| Trust from body language: door / bedside / seated, eye contact, turning away, nodding, smiling, staring at the record | `shared/engine.js`, `public/js/signals.js` |
| Trust from words: introduction, name, empathy, permission, summaries, jargon, judgemental remarks, interruptions | `shared/language.js` |
| Patient cues (looks away, pauses, goes quiet) when holding back; did the student pick them up? | engine + `room.js` |
| Training mode: live trust meter, hints, inner voice ("He's still at the door…") | `public/js/main.js`, `ui.js` |
| Test mode: no hints, full report at the end | |
| Neurological exam on the avatar (smile → facial droop, raise arms → drift, follow finger …) | `perform_exam` tool, `room.js` |
| Patient record panel with relatives and confidentiality; staring at it costs trust | `ui.js` |
| Freeze-frame question after bad news (training) | `bad_news_received` tool |
| Feedback report: score, facts uncovered / held back / missed, cues, trust timeline, body-language stats, transcript, "what was really going on" | `shared/report.js`, `ui.js` |
| Evaluation bot: N simulated interviews per doctor style, checked against the fact sheet | `eval/run_eval.js` |
| Letter in, patient out: generate a case file from a doctor's letter | `scripts/make-case.mjs` |

### Cases

* `seizure-first`: first generalised seizure. **Same disease, two patients:**
  * **Gerd**, 56, a delivery driver who downplays everything. He hides alcohol withdrawal, his fear of a brain tumour and the risk to his licence.
  * **Lena**, 23, an anxious student who over-shares. She hides her flatmate's ADHD pills and the party.
* `stroke-minor`: **Dieter**, 68, minor stroke. He hides that he stopped his blood thinner, an ignored TIA, and that he is his wife's only carer. Good for the exam: lopsided smile, left arm drift.

Both are **drafts** and need a mentor to check the medical content before the demo.

---

## The demo moment (30 seconds)

1. Stay at the door (`1`) and ask "How much do you drink?" → *"Just the usual. A beer after work."* He looks away. In training mode the inner voice says *"They haven't even come in."*
2. Walk in (`2`), introduce yourself, sit down (`3`), say something empathic, then ask again in a non-judgemental way → he admits 7–8 beers a night and stopping cold turkey on Friday.
3. End the session. The report shows the trust curve, the two disclosure points and the cue he gave.

See `docs/DEMO_SCRIPT.md`.

---

## Evaluation ("proof, not luck")

```bash
npm run eval                                              # offline: scripted doctors vs mock patient, no API cost
node eval/run_eval.js --patient llm --doctor llm --judge llm --runs 5      # full AI run
EVAL_BASE_URL=http://<hm-gpu>:8000/v1 EVAL_MODEL=Qwen/Qwen3.5-27B \
  node eval/run_eval.js --patient llm --doctor llm --judge llm --runs 10   # doctor + judge on the HM GPU
```

It runs four doctor styles (empathic & seated / stays at the door / rushed & judgemental / jargon) against each persona and reports:

* trust at the end
* secrets shared
* key facts uncovered
* leaks: secrets that came out before trust was earned (deterministic check)
* with an LLM judge: invented facts, contradictions and out-of-character answers

Results go to `eval/results/`.

Offline baseline (scripted doctors vs mock patient, `npm run eval`):

| Patient | Doctor style | End trust | Secrets shared | Key facts |
|---|---|---|---|---|
| Gerd | Empathic, sits down at eye level | 97 | 4 / 6 | 18 / 19 |
| Gerd | Stays at the door | 12 | 0 / 6 | 8 / 19 |
| Gerd | Standing, rushed and judgemental | 9 | 0 / 6 | 5 / 19 |
| Lena | Empathic, sits down at eye level | 100 | 5 / 5 | 18 / 20 |
| Lena | Stays at the door | 12 | 0 / 5 | 7 / 20 |

0 secrets leaked before trust was earned. Run it with the AI patient and an LLM judge to get the real pitch numbers (invented facts / contradictions).

---

## Status and first steps (handover)

**Tested in the cloud build (headless Chrome, no key, no real camera):**
* the full offline flow: start → door → bedside → seated → report
* text mode including the tool loop, tested against a fake OpenAI server
* the format of the Realtime session request and the handling of Realtime events (stubbed data channel)
* the fallback to offline mode when voice fails
* the evaluation bot
* the case creator
* 14 unit tests, including the webcam signal logic on synthetic faces

**Not tested yet (do this first with the key and a laptop):**
1. `npm install && npm start`. Pick **Voice AI** and talk to Gerd. Check the latency shown in the status bar (aim for < 1.5 s). If the key has no `gpt-realtime-2.1`, set `REALTIME_MODEL=gpt-realtime-2` (or `-2.1-mini`) in `.env`.
2. Webcam with a real face. Watch the chips under the camera:
   * Eye contact should be on while you look at the screen and off when you look down.
   * Sitting / standing should flip when you stand up.
   * If it's too sensitive, tune the thresholds in `public/js/signals.js` (14° eye contact, 22° looking away, posture: face height and size).
3. Play the demo once and tune trust in `shared/engine.js`:
   * `NONVERBAL` rates
   * `VERBAL` deltas
   * per-fact `disclose.trust` in the cases

   Goal: door → guarded, seated + empathy → reveals within about 1 minute.
4. Have a mentor check both cases (`cases/*.json`, especially the `hidden_notes`, findings and freeze-frame answers).
5. Run `node eval/run_eval.js --patient llm --doctor llm --judge llm --runs 3` for the pitch numbers. That's about 24 short text conversations, cheap with `TEXT_MODEL=gpt-5.4-mini`.

## Configuration (`.env`)

| Variable | Default | |
|---|---|---|
| `OPENAI_API_KEY` | – | Avelios key. Stays on the server and never reaches the browser |
| `REALTIME_MODEL` | `gpt-realtime-2.1` | Voice patient. `gpt-realtime-2.1-mini` is about 3× cheaper for testing |
| `REALTIME_REASONING` | `low` | `minimal` is the fastest |
| `TEXT_MODEL` | `gpt-5.4-mini` | Text mode, AI fact check in the report, case creator |
| `TEXT_BASE_URL` / `EVAL_BASE_URL` | OpenAI | Any OpenAI-compatible server, e.g. vLLM on the HM GPU |

---

## Tests

```bash
npm test          # engine, trust, language, report, mock patient, webcam signal logic (14 tests)
npm run check     # validates all case files (schema, topics, secrets not in the prompt …)
npm run fake-openai   # fake OpenAI server on :4011 for testing the AI paths without a key
```

## Project layout

```
server/      Node server (no dependencies): static files, Realtime SDP proxy, chat proxy, session logs
shared/      PatientEngine, trust, language analysis, report, mock patient (browser + Node)
public/      Web app: 3D room (Three.js + TalkingHead), voice, webcam tracking, UI
cases/       Case files (JSON)
eval/        Evaluation bot
scripts/     check-cases, fetch-models, make-case (letter → case)
docs/        Architecture, contracts (case schema, events, tools), demo script
```

## Licences and credits

* [TalkingHead](https://github.com/met4citizen/TalkingHead) and [HeadAudio](https://github.com/met4citizen/HeadAudio) (MIT) by Mika Suominen. Three.js (MIT). MediaPipe Tasks Vision (Apache 2.0).
* Avatars: `gerd.glb` and `lena.glb` are the sample avatars from TalkingHead/HeadAudio, originally made with Ready Player Me, **CC BY-NC 4.0 (non-commercial)**. For anything beyond the hackathon, use the CC0 `mpfb.glb` from TalkingHead or your own avatar.
* Cases are fictional. Medical content is a draft and must be checked by a clinician.
