# Virtual Interview Patient

> **This branch (`marco-alternative`)** is the team's `master` (up to `65a4643`) plus a different patient engine: one model speaks, a second one listens and keeps
> the books, and code decides what may be said. It also changes the scoring, the time limit, the figures and the handling of a lost voice
> connection. What changed, how to run it next to `master` and what was measured: [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md)
> (German: [docs/ALTERNATIVE.de.md](docs/ALTERNATIVE.de.md)). A 3.5-minute recording of the real voice path is in
> [docs/media/demo-voice.mp4](docs/media/demo-voice.mp4).

**Real patients don't just listen. They watch.** VIP is a virtual neurology patient for practising history-taking and difficult conversations. Students speak with a responsive patient in a 3D clinical scene, while body language shapes trust and what the patient is willing to share.

## Datasets

Browse the case reports, VIP cases, and QA oracle in the [datasets folder](datasets/README.md), with an offline viewer that needs no server.

## Features

- Voice patient using OpenAI Realtime; typing works at the same time, and text mode takes over when voice cannot start
- 3D bedside and desk scenes with a TalkingHead avatar and streaming lip-sync
- Webcam body-language tracking with near (desk) and far (bedside) modes; camera processing runs in the browser
- Facts in steps: guarded facts are played down first, the truth comes after follow-up questions; trust locks sensitive facts
- Patient cues such as hesitation and looking away
- Neurological examination performed on the avatar, including case-specific deficits
- Training mode with trust, hints, to-do list and a live logic view (key `L`); test mode without help
- Time limit with a visible clock; the test ends by itself, the training counts overtime
- Mute, connection status, and "Reconnect voice" or "Continue in text" after a lost connection
- Patient record panel with history, medication, allergies, notes, and contacts once they are identified
- Feedback report for uncovered facts, cues, and performance
- Case creator on the start screen: a letter, a short problem or a case form becomes a new patient
- Optional local text LLM backend through an OpenAI-compatible endpoint such as Ollama with Qwen

## Quick start (Windows PowerShell)

Node 24 is required (`node --version`).

```powershell
npm ci
Copy-Item .env.example .env
npm run fetch-models     # optional: webcam models and runtime from disk instead of the network
```

Set the keys and backends you want in `.env` or in the shell (see configuration below), then run:

```powershell
npm run dev
```

Wait for `VIP server listening` in the terminal, then open <http://127.0.0.1:5173>. Without an OpenAI key, the app uses its scripted patient and text mode. Without a camera, the keyboard simulation
starts by itself. If PowerShell refuses to run `npm`, use `npm.cmd`.

To run a second copy at the same time, set both ports in the shell: `$env:VITE_PORT = "5174"; $env:PORT = "8788"; npm run dev`.

### Check examiner-provided cases before the judging

The start screen's "Create a patient from a letter or a short problem" turns an examiner's letter (English or German) or a
two-line problem into a new patient. "Use template" next to "Generate patient" adds a case form (patient, setting,
story, diagnosis, ... your task, objectives): filled fields are kept, empty ones are completed by the model, and the
task and objectives appear on the scenario card. To check it with the real model (no files are written):

```powershell
npx tsx scripts/try-examiner-cases.ts
```

It runs a full letter, a two-line problem, a German letter and a case form with German entries, and prints for each
whether it became a valid patient, the mode, name, voice, number of facts and how long it took (for the form also the
task, the objectives and whether any template [hints] were left).

## Configuration

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | OpenAI key for voice, text, observer and report. Stays on the server. Empty: scripted patient in text mode. |
| `OPENAI_REALTIME_MODEL` | Model for the Realtime voice session; default `gpt-realtime-2.1`. |
| `OPENAI_TRANSCRIBE_MODEL` | Model that transcribes the student; default `gpt-4o-mini-transcribe`. |
| `OPENAI_TTS_MODEL` | Model for the spoken lines of relatives in the room; default `gpt-4o-mini-tts`. |
| `OPENAI_REALTIME_REASONING` | Reasoning before speaking: `minimal` (default), `low`, `medium`, `high`. |
| `OPENAI_TURN_EAGERNESS` | How quickly the patient decides the student has finished: `low`, `medium`, `high` (default). |
| `OPENAI_NOISE_REDUCTION` | Microphone noise reduction: `near_field` (default, headset), `far_field`, `off`. |
| `PATIENT_DISCLOSURE` | Who counts follow-up questions: `observer` (default, by meaning), `meaning`, `keywords`. See [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md). |
| `TEXT_BASE_URL` | Optional OpenAI-compatible text API base URL; defaults to OpenAI. For local Ollama, use `http://localhost:11434/v1`. |
| `TEXT_API_KEY` | Optional key for the text backend; defaults to `OPENAI_API_KEY` on OpenAI. Local backends need none. |
| `TEXT_MODEL` | Text patient, clinical note and case creator; default `gpt-6-luna` (the older name `OPENAI_TEXT_MODEL` still works). For Ollama, e.g. `qwen3.5:9b`. |
| `OBSERVER_MODEL` | Model that listens in; default: same as `TEXT_MODEL`. |
| `JUDGE_MODEL` | Model for the final report; default `gpt-6.1-terra`, on a custom `TEXT_BASE_URL` the text model. |
| `TEXT_REASONING_EFFORT` | Optional reasoning effort for text requests. |
| `PORT` | Node server port; default `8787`. Set it in the shell so that the web proxy uses it too. |
| `VITE_PORT` | Web port; default `5173`. Shell only. |

At start the server checks the text, observer and judge models. If OpenAI refuses one for this key, it uses `gpt-5.4-mini`; the log and
<http://127.0.0.1:8787/api/health> show which models are active. [.env.example](.env.example) lists every variable with its default.

## Keyboard simulation

The app asks for the camera when an encounter begins. Without a camera the simulation is active; with a camera these keys override it
until you press them again. With the encounter active:

| Key | Simulation |
| --- | --- |
| `1` | Door position |
| `2` | Room position |
| `3` | Bedside position |
| `4` | Toggle eye contact |
| `5` | Toggle low/standing posture (low represents eye level) |
| `6` | Toggle arms crossed |
| `7` | Toggle turned away |
| Hold `8` | Smile |
| `9` | Nod |
| `V` | Toggle camera preview |
| `S` | Sit down or stand up (only while the simulation is active) |

Other keys: `L` logic view (Training), `M` mute, `R` patient record, `H` disinfect hands, `A` speak with a relative in private, `B` back to the
patient, `O` ask relatives out, `I` invite them back. The corridor case adds `P` (quiet room), `K` (knock) and `E` (enter).

## Architecture

```text
Browser (one page)
├── Three.js + TalkingHead ──> 3D room, patient, animations, lip-sync
├── MediaPipe Tasks Vision ──> local camera: face (near) / body (far)
├── OpenAI Realtime (WebRTC) ──> speech in/out + patient function calls
└── Event bus ──> trust, disclosure steps, patient cues, session timeline

Small Node server
├── opens the Realtime session for the browser (API key stays server-side)
├── observer: second model listens to each line (follow-ups, wording, facts said)
├── case files
└── transcript ──> clinical note and feedback report
```

## Folder map

```text
cases/             Patient scenarios (stroke and TIA)
datasets/          Case reports, cases, QA oracle, judge benchmark, patient evaluation
docs/              Team brief, demo material, measurements
scripts/           Offline tests (test-*.ts), checks, evaluations, data tools
server/            API, observer, patient text fallback, and report generation
shared/            Case, event, and patient prompt contracts
vendor/            TalkingHead and HeadAudio source
web/src/scene/     Three.js room and avatar
web/src/vision/    MediaPipe tracking and keyboard simulation
web/src/voice/     Realtime voice and text connections
web/src/game/      Trust, disclosure, cues, and session logic
web/src/ui/        Setup, encounter, record, and report UI
web/public/        Avatar and audio assets
```

## Credits and licences

The app shows the same list under *About & credits* (data: [shared/credits.ts](shared/credits.ts)); details per figure are in
[docs/AVATARS.md](docs/AVATARS.md). **Open point for the team: this repository has no LICENSE file, so the licence of its own code is not stated.**

**Room and characters**

- Hospital room: ["Updated Hospital Room"](https://sketchfab.com/3d-models/updated-hospital-room-750ab38d2cba46729bd495820d001325) by The Center for
  Digital Humanities UArizona, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Textures resized for the browser.
- `frank.glb`, `linda.glb`, `tom.glb`, `margaret.glb`: created by the team with [Avaturn](https://avaturn.me) from synthetic portraits
  (RealVisXL, not real people), Avaturn Terms of Use. Rigs prepared, mouth shapes added.
- `woman30.glb` (Hannah Collins, Claire Donnelly): team asset from `public/avatars/woman.glb` on the `essa-feature` branch, exported with Avaturn and
  Blender, Avaturn Terms of Use, no separate asset licence recorded. Speech shapes prepared, hair and outfit tinted per patient.
- Gregory Hale uses `frank.glb` with his own hair, outfit and skin tint.
- `julia.glb`, `david.glb` (fallback figures): Ready Player Me, bundled unchanged. Individual asset licences are undocumented; TalkingHead names
  CC BY-NC 4.0 for its Ready Player Me example `brunette.glb`.
- `mpfb.glb` (last fallback): TalkingHead example made with Blender and MPFB, CC0, bundled unchanged.

**Clinical cases**

- Hannah Collins and Claire Donnelly ([PMID 24707268](https://pubmed.ncbi.nlm.nih.gov/24707268/)) and Gregory Hale
  ([PMID 30766737](https://pubmed.ncbi.nlm.nih.gov/30766737/)) follow published case reports from PMC-Patients (Zhao et al., *Scientific Data* 2023),
  [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Names, jobs, life stories, personalities and dialogue are fictional.
- The three other cases (Frank Miller twice, Margaret Hughes) are written by the team and await review by a clinician. See [docs/CASES.md](docs/CASES.md).

**Software**

- [TalkingHead](https://github.com/met4citizen/TalkingHead) — MIT. [HeadAudio](https://github.com/met4citizen/HeadAudio) — MIT.
  [three.js](https://github.com/mrdoob/three.js) — MIT. [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) — Apache-2.0.

**Guideline corpus and references**

- Passages for the report judge: Wikipedia (CC BY-SA 4.0) and Open RN *Nursing Fundamentals 2e* (CC BY 4.0), listed one by one in the app.
- Project ideas and references: Avelios HackaTUM challenge brief; Calgary-Cambridge consultation guide; SPIKES protocol; AGBonnet
  augmented-clinical-notes (MIT, synthetic conversations), MTS-Dialog and ACI-Bench (CC BY 4.0), MTSamples (public sample reports), and the
  [NoteChat paper](https://arxiv.org/abs/2310.15959).

**Fonts**

- Manrope, Unbounded and JetBrains Mono, SIL Open Font License 1.1, loaded from Google Fonts (system fonts if unavailable).

## Evidence and data

- [Patient evaluation](docs/PATIENT-EVAL.md): fixed interviews with the speaking model, team state and this branch, with a control run.
- [Voice probe](docs/VOICE-PROBE.md): response time over a synthetic microphone, with reference runs.
- Offline tests: 21 scripts `scripts/test-*.ts` and two checks, no network or key; one command in [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md#evidence).
- [QA oracle results](docs/oracle-results.md) and [text-patient evaluation](docs/eval-results.md): measured on the team state, before the changes of this branch.
- [Judge benchmark](docs/judge-results.md): measured on the previous version of the benchmark.
- [Data and evidence](docs/DATA.md) for source provenance and licence caveats; [Scoring standards](docs/STANDARDS.md) for the rubric's references.
