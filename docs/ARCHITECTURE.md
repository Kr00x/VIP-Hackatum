# Architecture

```
Browser (one page, your laptop)
├─ Stage (room.js)          Three.js room + TalkingHead avatar, camera = student's viewpoint
├─ Tracker (tracking.js)    MediaPipe Face Landmarker → SignalProcessor (signals.js) → debounced signals
├─ Channel                  one of:
│   ├─ RealtimeChannel      OpenAI Realtime over WebRTC (speech ↔ speech, tool calls on the data channel)
│   ├─ LLMTextChannel       chat completions via /api/llm/chat + browser speech synthesis/recognition
│   └─ MockChannel          offline keyword patient (shared/mock.js)
├─ PatientEngine (shared/engine.js)  ← single source of truth
│     trust model · recall gating · cues · inner voice · hints · logs
└─ UI (main.js, ui.js)      trust meter, hints, transcript, record panel, freeze-frame, report

Node server (server/index.js, no dependencies)
├─ GET  /api/config, /api/cases, /api/cases/:id
├─ POST /api/realtime/session   browser SDP offer + session config (built by PatientEngine) → OpenAI /v1/realtime/calls → SDP answer
├─ POST /api/llm/chat           proxy to chat completions (OpenAI or any OpenAI-compatible server)
└─ POST /api/sessions           saves the session log + report to sessions/
```

The API key never leaves the server. The browser sends its WebRTC offer to our server, which adds the key and the session configuration (instructions, tools, voice). This is OpenAI's "unified interface".

## Why gated disclosure

A prompt that says "only reveal X when trust is high" leaks: the model knows X and sooner or later says it. Here the patient model **does not know** the sensitive facts. It only knows the topics and has to call `recall(topic, doctor_words)`. The engine compares the current trust score with the fact's threshold. It also gives a small bonus or penalty for how the question was phrased (normalising, empathic or judgemental). It then returns either the fact or a guarded answer plus instructions.

Consequences:
* **Trust mechanic is deterministic.** The door-vs-seated demo works every time.
* **No invented secrets.** Sensitive answers come from the case file.
* **Exact report.** Every share/guard decision is logged with time and trust.
* **Cues and inner voice for free.** A guarded result triggers the case file's cue animation and thought.

Public facts (on_ask) are in the prompt to keep latency low. Their coverage in the report is estimated from keywords and the patient's words, or checked by an LLM if a key is available.

## Time loop

`main.js` calls `engine.tick(dt)` every 250 ms:
1. Nonverbal trust drift: position (door −0.8/s after 4 s, seated +0.45/s up to 72), eye contact, looking/turned away, screen staring.
2. Situation notes for the model: position changes, trust band changes, "standing silently at the door".
3. UI: trust meter, hints, heart-rate monitor, avatar eye contact and mood.

Verbal trust changes happen when the student's transcript arrives (`engine.studentSaid`).

## Webcam signals

`signals.js` (pure, unit-tested) computes from face landmarks:
* head yaw/pitch relative to a **self-calibrated baseline** (first ~2.5 s, no setup step)
* face size and position

Debounced signals: `face_present`, `eye_contact`, `looking_away`, `turned_away`, `leaning_in`, `frown`, `far`.
Events: `smile`, `nod`, `posture` (seated / standing, from face height and size; leaving the frame upwards = standing).

Only the upper body is assumed (the mentors guarantee that). Standing up / sitting down switches between the bedside positions automatically (can be turned off on the start screen). Door ↔ bedside is via keys `1`/`2`.

## Latency

* Voice: semantic VAD with low eagerness, so the model doesn't jump in while the student thinks aloud.
* Reasoning effort is `low` by default.
* Public facts are in the prompt (no tool round trip). Only secrets cost a `recall` round trip, which sounds like natural hesitation.
* The status bar shows latency per turn (end of student speech → first patient audio) and the average.
