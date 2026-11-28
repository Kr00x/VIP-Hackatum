# Virtual Interview Patient

**Real patients don't just listen. They watch.** VIP is a virtual neurology patient for practising history-taking and difficult conversations. Students speak with a responsive patient in a 3D clinical scene, while body language shapes trust and what the patient is willing to share.

## Datasets

Browse the case reports, VIP cases, and QA oracle in the [datasets folder](datasets/README.md), with an offline viewer that needs no server.

## Features

- Voice patient using OpenAI Realtime, with text chat fallback
- 3D bedside and desk scenes with a TalkingHead avatar and streaming lip-sync
- Webcam body-language tracking with near (desk) and far (bedside) modes; camera processing runs in the browser
- Trust mechanic gates selected sensitive disclosures
- Patient cues such as hesitation and looking away
- Neurological examination performed on the avatar, including case-specific deficits
- Training mode with trust and hints, and test mode with a final feedback report
- Freeze-frame question after severe news in the stroke case
- Patient record panel with history, medication, allergies, relatives, and notes
- Feedback report for uncovered facts, cues, and performance
- Optional local text LLM backend through an OpenAI-compatible endpoint such as Ollama with Qwen

## Quick start (Windows PowerShell)

```powershell
npm install
Copy-Item .env.example .env
```

Set the keys and backends you want in `.env` (see configuration below), then run:

```powershell
npm run dev
```

Open <http://localhost:5173>. Without an OpenAI key, the app uses its scripted patient and text mode. You can also choose keyboard tracking to demo without a camera.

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
| `OPENAI_API_KEY` | OpenAI API key for Realtime voice and hosted text/report calls. Keep it in the server-side `.env`. |
| `OPENAI_REALTIME_MODEL` | Model used for the Realtime voice session. |
| `OPENAI_TRANSCRIBE_MODEL` | Model used to transcribe student audio in Realtime sessions. |
| `OPENAI_TEXT_MODEL` | Hosted model used for text chat and report grading. |
| `TEXT_BASE_URL` | Optional OpenAI-compatible text API base URL; defaults to OpenAI. For local Ollama, use `http://localhost:11434/v1`. |
| `TEXT_API_KEY` | Optional key for the text backend; defaults to `OPENAI_API_KEY`. For local Ollama, use `ollama`. |
| `TEXT_MODEL` | Optional text backend model override; for Ollama, the example is `qwen3.5:9b`. |
| `PORT` | Node server port; defaults to `8787`. Vite serves the web app at `5173`. |

## Keyboard simulation

Choose **Keyboard** under Body language on the start screen. With the encounter active:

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

## Architecture

```text
Browser (one page)
├── Three.js + TalkingHead ──> 3D room, patient, animations, lip-sync
├── MediaPipe Tasks Vision ──> local camera: face (near) / body (far)
├── OpenAI Realtime (WebRTC) ──> speech in/out + patient function calls
└── Event bus ──> trust, patient cues, session timeline

Small Node server
├── ephemeral Realtime session token (API key stays server-side)
├── case files
└── transcript ──> extraction and feedback report
```

## Folder map

```text
cases/             Patient scenarios (stroke and TIA)
docs/              Team brief and demo material
server/            API, patient text fallback, and report generation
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

- [TalkingHead](https://github.com/met4citizen/TalkingHead) — MIT.
- [HeadAudio](https://github.com/met4citizen/HeadAudio) — MIT. The `julia.glb` and `david.glb` avatars come from the HeadAudio repository; retain its licence and attribution notices when redistributing them.
- `mpfb.glb` — CC0.
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) — Apache-2.0.
- Project ideas and references: Avelios HackaTUM challenge brief; Calgary-Cambridge consultation guide; SPIKES protocol; AGBonnet augmented-clinical-notes (MIT), MTS-Dialog and ACI-Bench (CC BY 4.0), MTSamples (public sample reports), and the [NoteChat paper](https://arxiv.org/abs/2310.15959). The augmented-clinical-notes conversations are synthetic. Case scenarios are authored for this demo.

## Evidence and data

See [Data and evidence](docs/DATA.md) for source provenance, licence caveats, and what is built versus planned; see [Scoring standards](docs/STANDARDS.md) for the references informing the rubric. Oracle evaluation results: **TODO numbers** (see the results placeholders in DATA.md).

## 3D assets

- Hospital room: "Updated Hospital Room" by The Center for Digital Humanities UArizona (https://sketchfab.com/3d-models/updated-hospital-room-750ab38d2cba46729bd495820d001325), licensed CC BY 4.0. Textures downscaled to 2048 px; also reused on the procedurally built corridor, clinic and side room.
- Avatar portraits for upcoming avatars: synthetic faces generated by the team (RealVisXL on a local GPU), not real people.
