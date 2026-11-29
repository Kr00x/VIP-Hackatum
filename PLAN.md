> Historical working notes of the team (state of 28 Nov). For this branch see [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md).

# VIP – Build Plan (overnight, claudex lanes)

Design: `docs/VIP-team-brief.md`. Contracts: `shared/types.ts` (do not edit in lanes).
Stack: Vite + vanilla TypeScript (`web/`), Node + Express via tsx (`server/`), three@0.186,
TalkingHead 1.8 (`vendor/TalkingHead`, alias `@talkinghead`), HeadAudio (`vendor/HeadAudio`, alias `@headaudio`,
worklet + model in `web/public/headaudio/`), MediaPipe Tasks Vision, OpenAI Realtime over WebRTC.
Reference for Realtime + TalkingHead + HeadAudio wiring: `vendor/HeadAudio/openai.html` (working demo).

Run: `npm run dev` (server :8787, web :5173, Vite proxies `/api`). No `.env` key → mock patient, text mode.

## Rules for every lane
- Touch only your own folder(s). Never edit `shared/types.ts`, `package.json`, `web/src/main.ts`, `web/index.html`, other lanes' folders.
- No new npm dependencies. Do not run `npm install`. Do not commit.
- Browser modules talk only through `bus` (`web/src/bus.ts`) and the exported API below.
- Acceptance check for your lane: `npx tsc --noEmit -p tsconfig.<lane>.json` passes.
- English UI text. Keep code simple and robust; the demo must not crash. Catch errors, log them, keep running.

## Module APIs (what `main.ts` will call)

### Lane A – server + patient brain + voice (`server/`, `shared/patientPrompt.ts`, `shared/patientTools.ts`, `web/src/voice/`)
Server (`server/index.ts`, Express, port from `PORT` or 8787, loads `.env` with dotenv):
- `GET /api/health` → `Health`
- `GET /api/cases` → `CaseSummary[]` (reads `cases/*.json`)
- `GET /api/cases/:id` → `CaseFile`
- `POST /api/realtime/session` body `{ sdp: string, caseId: string, state: PatientState }` → answer SDP (text/plain).
  Server builds the session (model `OPENAI_REALTIME_MODEL`, voice from case, instructions from `buildInstructions`,
  tools `PATIENT_TOOLS`, input transcription with `OPENAI_TRANSCRIBE_MODEL`, server VAD) and forwards SDP + session as
  multipart form to `https://api.openai.com/v1/realtime/calls?model=…` with the server key (see openai.html). Key never reaches the browser.
- `POST /api/chat` body `ChatRequest` → `ChatResponse`. With key: OpenAI Chat Completions (`OPENAI_TEXT_MODEL`) with the same
  instructions and tools (function calling). Without key: `server/mock.ts` scripted patient (keyword matching on facts,
  respects `allowedFactIds`, emits `reveal_fact`, `show_cue` when a cue topic is hit but the fact is not allowed yet,
  `perform_exam` for exam requests, `bad_news_received` when the student delivers the case's bad news, `think` lines).
- `POST /api/report` body `SessionLog` → `Report`. With key: LLM grading against the case file (JSON output). Without key or on
  error: heuristic report (facts uncovered = `reveal_fact` calls + keyword match in patient turns; cues noticed = student
  mentions feelings/hesitation within 2 turns after a `show_cue`; nonverbal verdicts from signals; quiz result).
`shared/patientPrompt.ts`: `buildInstructions(c: CaseFile, s: PatientState): string` – role-play rules: stay in character, lay
language, short answers (1–3 sentences), reveal only facts in `allowedFactIds` and only when asked, deflect or deny others in
character, never invent facts outside the case, call `reveal_fact` when revealing, call `show_cue` when asked about a hidden
topic with a cue, call `perform_exam` when asked to do an exam step (describe the finding naturally), call `set_mood` on
emotional change, call `think` with a short private thought every few turns, call `bad_news_received` once when told the bad
news and react per `badNews.reaction`, react to `[Nonverbal]` system notes in character, leave (body_action leave_room) if
`shouldLeave`. `shared/patientTools.ts`: `PATIENT_TOOLS` (Realtime tool JSON schemas) + `toChatTools()` for Chat Completions.
Voice client (`web/src/voice/index.ts`):
```ts
export interface PatientConnection {
  readonly kind: 'realtime' | 'text';
  start(caseFile: CaseFile, state: PatientState): Promise<void>;
  sendStudentText(text: string): Promise<void>;
  updateState(state: PatientState): void;      // realtime: session.update instructions; text: used on next call
  injectNonverbal(note: string, respond: boolean): void; // system message "[Nonverbal] …"; respond → response.create
  stop(): void;
  onRemoteAudio?: (stream: MediaStream) => void; // realtime only, set by main.ts, passed to the scene for lip-sync
}
export function createRealtimeConnection(): PatientConnection;
export function createTextConnection(): PatientConnection;
```
Both emit on the bus: `transcript` (student + patient turns), `patient:tool`, `patient:speaking`, `student:speaking`, `error`.
Realtime: mic via getUserMedia, data channel `oai`, opening line via a system `response.create`, handle
`response.function_call_arguments.done` (emit `patient:tool`, then send `function_call_output` so the model continues),
`conversation.item.input_audio_transcription.completed` (student), `response.output_audio_transcript.done` (patient),
`output_audio_buffer.started/stopped`, `input_audio_buffer.speech_started/stopped`.

### Lane B – 3D scene (`web/src/scene/`)
```ts
export interface SceneController {
  init(container: HTMLElement): Promise<void>;
  loadCase(c: CaseFile, setting: Setting): Promise<void>; // avatar + room + pose for setting + symptoms + baseline mood
  attachRemoteAudio(stream: MediaStream): void;   // HeadAudio lip-sync (copy wiring from openai.html)
  applyTool(call: PatientToolCall): void;          // set_mood, show_cue, perform_exam, body_action; ignore others
  setViewer(state: NonverbalState): void;          // head-coupled camera (subtle parallax) + patient gaze follows student
  setSpeaking(speaking: boolean, text?: string): void; // text mode: fake mouth movement / hand gestures while "speaking"
  setHeartRate(bpm: number): void;                 // bedside monitor (bed setting)
  freeze(on: boolean): void;                       // pause animation + blur (CSS filter on container)
  dispose(): void;
}
export function createScene(): SceneController;
```
Use TalkingHead standalone (its own renderer/scene/camera) and add room meshes to `head.scene`. Simple low-poly room built
from primitives (floor, walls, door, hospital bed with raised head-end, bedside monitor, desk + 2 chairs, window).
Settings: `bed` → patient half-sitting in bed, camera from bedside; `desk` → patient seated across a desk, camera at desk
height. Lying/sitting via TalkingHead poses (`playPose`, built-in pose names) or bone rotations; fall back to standing if a
pose fails. Deficits: facial droop via blendshapes (mouthFrown/mouthLeft/Right, e.g. on the affected side, stronger when
`perform_exam smile/show_teeth`), arm drift via upper-arm bone rotation after `raise_arms`, tremor via small sinusoidal hand
bone rotation, limp via `walking.fbx` (`/animations/walking.fbx`) with uneven speed or a simple tween. `leave_room`: patient
walks/tweens to the door and disappears. Cues: `looks_away` (lookAt away for 2 s), `hesitates`/`sighs` (head down + mood),
`rubs_arm` (hand gesture), `fidgets`, `tears_up` (sad mood). Avatar url from `c.patient.avatar.url` (`/avatars/mpfb.glb`,
`/avatars/david.glb`, `/avatars/julia.glb`).

### Lane C – vision (`web/src/vision/`)
```ts
export interface VisionController {
  start(opts: { source: 'camera' | 'video' | 'keyboard'; videoUrl?: string; preview?: HTMLElement }): Promise<void>;
  setSetting(setting: Setting): void; // expected framing: desk → near, bed → far
  stop(): void;
}
export function createVision(): VisionController;
```
MediaPipe Tasks Vision (`@mediapipe/tasks-vision`, wasm from jsdelivr CDN matching the installed version, models from
Google storage URLs, GPU delegate with CPU fallback): Face Landmarker (blendshapes + facial transformation matrix) and Pose
Landmarker (lite). Emit `nonverbal:state` ~5×/s and debounced `nonverbal:signal` (state must hold ~2 s before on/off; `nod` is
instant). Auto mode: face box large → `near` (face signals: eye contact via head yaw/pitch, smile/frown from blendshapes, nod
from pitch oscillation, leaning in from face size increase, turned away); face small or full body visible → `far` (zone from
apparent shoulder width: small → door, large → bedside; posture from nose height vs. shoulders/hips and frame; arms crossed
from wrists near opposite elbows; turned away from shoulder z / visibility). Hysteresis between modes. Never throw on missing
landmarks; return `unknown`. Preview: small mirrored video with skeleton overlay, toggle with key `V`. Keyboard simulation
(always available, overrides camera while a key is held/toggled): `1` door, `2` room, `3` bedside, `4` toggle eye contact,
`5` toggle low/eye level, `6` toggle arms crossed, `7` toggle turned away, `8` smile, `9` nod. Source `video` plays a
recorded file for testing.

### Lane D – game logic + UI (`web/src/game/`, `web/src/ui/`)
```ts
// web/src/game/index.ts
export interface GameController {
  start(c: CaseFile, mode: AppMode, setting: Setting): void; // subscribes to bus
  getState(): PatientState;
  stop(): SessionLog;
}
export function createGame(): GameController;
// web/src/ui/index.ts
export interface UIDeps {
  listCases(): Promise<CaseSummary[]>;
  loadCase(id: string): Promise<CaseFile>;
  onStart(o: { caseFile: CaseFile; mode: AppMode; setting: Setting; voice: boolean; visionSource: 'camera' | 'keyboard' }): void;
  onEnd(): void;
  onStudentText(text: string): void;
}
export interface UIController {
  showStart(health: Health): void;
  showEncounter(c: CaseFile, mode: AppMode, setting: Setting): void;
  showLoading(text: string): void;
  showReport(r: Report): void;
}
export function mountUI(root: HTMLElement, deps: UIDeps): UIController;
```
Game: trust engine 0..100 from `case.trust.start`. Nonverbal: at_door >5 s while talking −, standing_over in bed setting −,
eye_level/seated +, eye contact while patient speaks +, no eye contact for long −, arms crossed −, turned away −, smile/nod
small +. Verbal (student transcript keywords): empathy phrases ("I understand", "that sounds", "must be", "sorry",
"take your time") +, introducing yourself +, interrupting the patient (student speaking while patient speaking) −. Clamp,
rate-limit, every change emits `trust:change` with a reason. `allowedFactIds` = facts whose rule passes (`on_ask` always,
`trust` if trust ≥ min, `relative_absent` if no relative). Emit `patient:state` on change. Outcome: `shouldLeave` per
`case.outcome`. Spontaneous reactions: build a short `nonverbalNote` (e.g. "The doctor is still standing at the door") –
main.ts forwards it to the voice layer; at most one spontaneous reaction per 20 s. Screen-staring: record open + no eye contact
while patient speaking → accumulate ms and −trust. Freeze-frame: on `patient:tool bad_news_received` and `badNews.severe`,
max once per session, after ~3 s emit `quiz:open`; on `quiz:answer` log it. Training mode: emit `hint`s (e.g. "You are still
at the door – step closer", "Patient looked away when you asked about alcohol – ask how they feel"). Test mode: no hints.
UI (own CSS file `web/src/ui/ui.css`, imported from `web/src/ui/index.ts`): start screen (case cards, mode toggle
training/test, setting toggle desk/bed defaulting to case setting, voice on/off depending on health.openai, camera vs
keyboard), scenario card overlay before start, encounter HUD (training: trust meter, hints toast, inner-voice bubble from
`think`, live list of uncovered facts; both modes: transcript drawer, text input (always available fallback), record panel
button `R` from `case.record`, end button), freeze-frame overlay (blurred background, question + options, emits
`quiz:answer`), report view (score rings, facts uncovered/missed, cues, nonverbal verdicts, trust curve as inline SVG, quiz,
strengths/improvements, diagnosis reveal, restart button). Dark clean look, no frameworks.

### Lane E – cases (`cases/`, `scripts/check-cases.ts`)
Two neurology cases as JSON matching `CaseFile`; `scripts/check-cases.ts` imports both with `satisfies CaseFile`.
1. `stroke-truck-driver.json` – bed setting, stroke unit day 1. Frank Miller, 62, long-haul truck driver, dry humour,
   downplays everything ("my wife made me come"). Minor right-hemisphere ischaemic stroke: left facial droop, left arm drift,
   speech intact. Hidden: atrial fibrillation diagnosed last year, stopped his blood thinner months ago (trust 55, cue
   looks_away), smokes 20/day for 30 years (on_ask), ~4 beers every evening (trust 70, cue hesitates), father died of a
   stroke (concern, trust 45, cue sighs), afraid of losing his licence and job. Bad news (severe): it was a stroke and he must
   not drive a truck until cleared by specialists (months) → reaction anger/denial; freeze question about reading his reaction.
   Record: wife Linda (supportive, authorized), son Tom (estranged, not authorized). avatar `/avatars/david.glb` body M, voice `ash`.
2. `tia-teacher-anxious.json` – desk setting, neurology outpatient clinic. Margaret Hughes, 58, primary-school teacher, anxious
   and chatty, asks many questions, over-explains. Transient episode 5 days ago: right hand weakness + word-finding trouble for
   20 minutes, fully resolved (TIA); exam now normal. Hidden: high blood pressure, pills taken irregularly (trust 55), recent
   high stress at school (on_ask), mother had dementia → fear of "losing her mind" (trust 50, cue fidgets), occasional
   palpitations (on_ask). Bad news: not severe (`severe: false`) – needs urgent work-up and secondary prevention.
   avatar `/avatars/julia.glb` body F, voice `marin`.
Each case: 8–12 facts (lay phrases in natural spoken English), 2–3 cues, exam findings for smile/raise_arms/follow_finger/
squeeze_hands/walk, symptoms, record (summary, history, medications, allergies, relatives, notes), outcome
(case 1: `leavesIfTrustBelow: 20`), `trust.start` 45–50, scenario card (2–3 sentences: setting, who, task), studentTask.
Medically plausible, conservative; a mentor will review.

## Integration (main session)
`web/src/main.ts` wires: UI → load case → scene.loadCase → vision.start → game.start → connection.start; bus routing:
`patient:tool` → scene.applyTool; `nonverbal:state` → scene.setViewer; `patient:state` → connection.updateState (+ inject
note); `patient:speaking` → scene.setSpeaking + heart rate from trust; `quiz:open` → scene.freeze(true); `quiz:answer` →
freeze(false); end → game.stop → POST /api/report → ui.showReport.

## Status
See `STATUS.md`.


---

# Round 2 – realistic encounter, relatives, standards rubric, role safety

Goal: the core of the task, not UI polish. (1) The encounter starts before the chair: knock and enter on the ward,
the patient walks into the clinic room, or a relative stops the student in the corridor. (2) Relatives can stand next to
the patient, speak with their own voice, be asked to step out, or be taken aside; confidentiality follows the record
(`Relative.authorized`) and the patient's consent. (3) Scoring follows published standards (Calgary-Cambridge,
SPIKES, NURSE, WHO hand hygiene, confidentiality rules, FAST/NIHSS) with weights and reasons. (4) The voice patient
never breaks the role ("can you do the woman's voice?" must not get "I can't switch my voice").

New contracts in `shared/types.ts` (main session only): `EntryKind`, `Phase`, `Location`, `Encounter`, `Objective`,
`StudentAction`, `RelativeAction`, `RubricItem`, `RubricResult`, extended `Relative`, `PatientState`
(`phase`, `location`, `persona`, `relativesPresent`, `consent`), `TranscriptTurn` (`speaker: 'relative'`, `who`),
`ChatRequest.messages` (`role: 'relative'`, `who`), `SessionLog` (`entry`, `actions`, `phases`, `consent`,
`characterBreaks`, `rubric`), `Report` (`rubric`, `phaseScores`, `flags`), new tools `relative_speak`,
`relative_action`, `consent`, new bus events `student:action`, `encounter:phase`, `director:note`, `persona:switch`,
`relative:speaking`, `rubric:update`. Helpers in `shared/encounter.ts` (`encounterOf`, `relativeById`, `startOf`) –
main session owns it; use it, do not edit it.

## Encounter flows
- `knock_enter` (ward, bed): start `outside_door` (corridor camera facing a closed door). `knock` → game sends the
  director note "[Event] Someone knocks on your door." (respond) → patient answers ("Yes? Come in."). `enter` → door
  opens, camera walks to the room's door position, phase `conversation`. Entering without knocking, or before the
  answer, is a rubric miss and the patient reacts (startled). Relatives with `present: true` stand next to the bed.
- `patient_enters` (clinic, desk): start `waiting_patient` (student at desk, empty patient chair, door closed).
  After ~3 s the scene plays a knock. `call_in` (or the student saying "come in") → patient walks in (limps when the
  case has `limp`), sits down, phase `conversation`. Standing up / greeting is scored.
- `hallway`: start `hallway` (corridor, a relative approaches). The voice model plays the relative (`persona` =
  relative id, realtime voice = relative voice), opening with `Relative.openingLine`. The student can talk there
  (public place – sharing medical details there is a confidentiality miss), `move_somewhere_private` (phase `aside`,
  location `aside`), or `enter` the patient's room (phase `outside_door`, the relative comes along and is present in
  the room). If the relative is not authorized and the patient has not consented, disclosing diagnosis/news to them is a
  confidentiality flag.
- In the room: `ask_relative_out` (relative walks out, not present), `invite_relative_back`, `take_relative_aside`
  (phase `aside`, persona = that relative, patient not present), `return_to_room` (phase `conversation`, persona
  patient, relative present again). The model can also move relatives itself with `relative_action` (e.g. the student
  says "Linda, could you give us a moment?").
- Consent: when the student asks the patient whether a relative may stay / be told, the patient answers from
  `Relative.patientWantsPresent` and calls `consent { relative, allowed }`. Unasked consent stays `unknown`.

## Personas and voices
- One voice model plays one persona at a time. Room = `patient` (realtime voice `c.patient.voice`); hallway / aside =
  that relative (realtime voice `Relative.voice`). Switching persona: game emits `persona:switch`, main stops the
  connection and starts a new one with `{ history }` (recent transcript, so the new persona knows what was said in
  its presence).
- While the persona is the patient, present relatives talk through the tool `relative_speak { relative, text }`; the
  scene plays it with TTS (`POST /api/tts`) in the relative's voice on the relative's avatar. The voice model must not
  speak those words itself.

## Ownership and APIs (lanes touch only their own files)

### Lane P – patient brain + server
Files: `shared/patientPrompt.ts`, `shared/patientTools.ts`, `server/index.ts`, `server/openai.ts`, `server/text.ts`,
`server/mock.ts`, `server/keywords.ts`, `scripts/eval.ts`, `scripts/smoke-server.ts`.
- `buildInstructions(c, state, history?: TranscriptTurn[])`: phase-aware, persona-aware (relative persona gets its own
  instructions), relatives present and how they speak (`relative_speak`), consent rules, hard role safety.
- `PATIENT_TOOLS` gets `relative_speak`, `relative_action`, `consent` (multi-argument tools). Export
  `toolsFor(persona: string)`: patient persona → all tools; relative persona → `think`, `set_mood` only.
- `POST /api/realtime/session` body `{ sdp, caseId, state, history?: TranscriptTurn[] }` → voice and instructions from
  `state.persona`.
- `POST /api/tts` body `{ text: string (≤ 400 chars), voice: string, instructions?: string }` → `audio/mpeg`
  (OpenAI `gpt-4o-mini-tts`), 503 JSON `{ error }` without key.
- `/api/chat` handles `role: 'relative'` messages and `state.persona`.
- Text backend: when `TEXT_BASE_URL` is api.openai.com and `TEXT_API_KEY` is empty, use `OPENAI_API_KEY`.
- Do not change `grade()` in `server/text.ts` (main session rewires it to Lane R's prompt).

### Lane R – standards rubric + report
Files: `shared/rubric.ts`, `shared/rubricDetect.ts`, `server/report.ts`, `docs/STANDARDS.md`, `scripts/test-rubric.ts`.
- `RUBRIC` data and the four functions in `shared/rubricDetect.ts` (signatures fixed).
- `server/report.ts`: keep `heuristicReport(c, log)` and `parseReport(text, baseline)` signatures; add rubric,
  phaseScores, flags; export `gradeMessages(c, log, baseline)` → chat messages for the LLM judge.

### Lane V – voice connection
File: `web/src/voice/index.ts`.
- `PatientConnection.start(caseFile, state, opts?: { history?: TranscriptTurn[] })` – persona from `state.persona`.
- New `injectEvent(text: string, respond: boolean)` (director notes, sent as given).
- Tool `relative_speak`: emit `patient:tool` and a `transcript` turn `{ speaker: 'relative', who, text }`, return
  `{"ok":true}`, no extra `response.create` for it.
- When `state.persona !== 'patient'`, the model's own speech is emitted as `transcript` `{ speaker: 'relative', who: persona }`.

### Lane S – scene
Files: `web/src/scene/**`.
- `loadCase(c, setting)` builds the start location from `startOf(c)` (corridor with door / desk room / hallway).
- `performAction(action: StudentAction): Promise<void>` – knock sound (WebAudio), door opening, camera walk-in,
  hand-rub, sit / stand camera height, relative walks out / back, transition to the aside room and back.
- `setPhase(phase, location, relativesPresent)` – idempotent: make the scene match the state.
- `patientEnter(): Promise<void>` – clinic flow: door opens, patient walks in (limp when the case says so), sits.
- `relativeSay(relativeId, text): Promise<void>` – TTS via `/api/tts` with `Relative.voice`, fallback
  `speechSynthesis`; lip-sync on the relative's avatar; emits `relative:speaking`.
- `setActiveSpeaker(id: string)` – 'patient' or relative id: remote audio + `setSpeaking` drive this avatar.
- `applyTool` handles `relative_action`.

### Lane G – game
Files: `web/src/game/**`, `scripts/test-game.ts`.
- Owns phase, location, persona, relativesPresent, consent; reacts to `student:action`, tool calls (`relative_action`,
  `consent`, `bad_news_received`), transcript (speech intents such as "come in", "could you give us a moment");
  emits `encounter:phase`, `persona:switch`, `director:note`, `patient:state`, `rubric:update`, training hints.
- Role safety: patient / relative lines matching `isOutOfCharacter` → `characterBreaks` + director note.
- `stop()` returns the extended `SessionLog` (with `rubric` from `evaluateRubric`).

### Lane C – cases
Files: `cases/*.json`, `scripts/check-cases.ts`.
- Add `encounter`, `objectives`, relative ids and details to both cases; new case `stroke-son-hallway.json`.

### Lane U – minimal UI
Files: `web/src/ui/**`.
- Keys + small buttons for `StudentAction` (only those valid in the current phase), objectives on the scenario card and
  a compact checklist in training mode, relative lines in the transcript, rubric section in the report.

### Integration (main session): `web/src/main.ts`, `shared/encounter.ts`, `shared/types.ts`, `.env`.
