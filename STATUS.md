> Historical working notes of the team (state of 28 Nov). For this branch see [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md).

# Morning summary (28 Nov, written ~03:15)

**What works (tested in the browser, text mode, local Qwen via Ollama):**
- Start screen → scenario card → 3D bedside (Frank, stroke) or desk (Margaret, TIA) scene with TalkingHead avatar and ECG monitor.
- Conversation with the patient (Qwen ~1.7 s median reply), lay language, in character.
- Exam requests trigger the avatar exam (perform_exam), cues (hesitates/looks away), inner voice (think), trust meter + hints (training), patient record (R).
- Bad news → freeze-frame quiz (once, severe cases only) → report with facts uncovered/missed, cues, quiz, trust curve.
- Evaluation bot: 12 simulated interviews, 96 patient replies: invented facts 2.1 %, contradictions 3.1 %, out of character 0 %,
  disclosure violations 15.6 % (stroke case 4.2 %, TIA case 27.1 % → use the stroke case for the demo; TIA case needs tuning).
  Details: docs/eval-results.md. Rerun with OpenAI for pitch numbers: `npx tsx scripts/eval.ts`.

**How to run:** put your OpenAI key into `OPENAI_API_KEY` in `.env` (text already uses local Qwen), then `npm run dev`, open http://localhost:5173.
Voice needs the key. Demo script: docs/DEMO-SCRIPT.md. Setup + keys: README.md.

**Not verified (needs you):** OpenAI Realtime voice + lip-sync, live webcam tracking/thresholds (web/src/vision/thresholds.ts),
animations with a visible browser window. Mixamo animations optional (web/public/animations/).

**Next steps (suggested):** 1) test voice with key, 2) test camera near/far + tune thresholds, 3) mentor review of cases,
4) record backup video, 5) rerun eval with OpenAI.

---

# Status (overnight build)

Started 28 Nov ~00:30. Target: demo-ready skeleton by 10:00.

| Lane | Scope | State |
|---|---|---|
| Foundation | repo, contracts, assets, configs | done |
| A | server + patient prompt + tools + mock | done, committed (live OpenAI untested) |
| A2 | voice client (realtime + text) | done, committed (live mic untested) |
| B | 3D scene | done, committed |
| C | vision (MediaPipe) | done, committed (live camera untested) |
| D1 | game logic (trust, gating, hints, quiz) | done, committed |
| D2 | UI | done, committed |
| E | cases | done, committed (needs mentor review) |
| A3 | Qwen/Ollama text backend (OpenAI-compatible) | done, committed |
| Integration | main.ts wiring, end-to-end test | done: full text-mode session works |
| EV | evaluation bot (pitch numbers) | done, committed |
| DOC | README + demo script | done, committed |

## Morning checklist (humans)
- `.env` exists (local Qwen via Ollama for text). Put your OpenAI key into `OPENAI_API_KEY` yourself. To use OpenAI for text too, empty TEXT_BASE_URL/TEXT_API_KEY/TEXT_MODEL.
- Optional: Mixamo FBX animations into `web/public/animations/`.
- `npm run dev`, open http://localhost:5173, test mic + camera.

## Test log (01:50)
- Start screen, scenario card, 3D bedside scene with Frank (avatar, ECG monitor), HUD, record panel (R), transcript: work in browser.
- Opening line from mock patient appears.
- Game logic via bus: eye level +6 trust, empathy phrase +7, allowed facts expand, training hint shows.
- /api/chat returned 502 while lane A3 was rewriting server files (server crashed mid-edit) – retest after A3.
- Keyboard simulation could not be tested: the built-in browser pane was hidden, so requestAnimationFrame was paused.

## Fix list
- Security: bind server to 127.0.0.1; cap chat message length/count; bounded regexes in server/mock.ts (after A3).

## Test log (02:30) – end-to-end text mode with local Qwen
- Full session works: greeting → history → exam (smile) → cue (hesitates on alcohol) → empathy raises trust → bad news → freeze-frame quiz → report.
- Qwen latency ~2–3 s per reply (text mode). Report: LLM grading times out with Qwen (20 s cap) → rule-based report shown.
- Fixed: tool-only replies showed "…" (now a follow-up call gets the spoken line); typed text no longer counts as interrupting;
  deterministic safety net adds perform_exam / bad_news_received when the LLM forgets; patient no longer narrates findings.
- Security fixes done: server binds 127.0.0.1, chat input capped, bounded regexes.
- Desk case (Margaret, test mode) loads and renders.

## Not verified yet (needs a human / key)
- OpenAI Realtime voice + lip-sync (needs OPENAI_API_KEY in .env).
- Live webcam tracking and thresholds (web/src/vision/thresholds.ts).
- Animations while the browser window is visible (my test browser was hidden, so rendering was paused).


## Round 2 (28 Nov) – realistic encounter, relatives, standards rubric, role safety

Built with 7 Codex lanes (see PLAN.md "Round 2") and integrated in `web/src/main.ts`.

- **Encounter starts before the chair.** Ward: corridor outside bed 4 → knock (K) → "Yes? Come in." → enter (E). Clinic: the patient knocks, you call her in (E or say "come in"), she walks in and sits. New case `stroke-son-hallway`: Tom (estranged son, not authorized) stops you in the corridor.
- **Relatives.** Linda stands at the bedside and speaks with her own TTS voice (`/api/tts`, gpt-4o-mini-tts). Ask out (O or "could you give us a moment"), invite back (I), take aside (A, the voice model switches persona), back to the patient (B). Consent questions are answered from the case (`patientWantsPresent`) and logged.
- **Standards rubric.** 40 items (Calgary-Cambridge, SPIKES + NURSE, WHO hand hygiene / patient ID, confidentiality GMC / MBO-Ä § 9 / StGB § 203, FAST / NIHSS, AHA/ASA onset, safety-netting) with weights and reasons in `docs/STANDARDS.md`. Live checklist in training mode, report section "Standards checklist" with flags.
- **Role safety.** Patient / relative never talk about AI, voices, prompts. "Can you do the woman's voice?" → "Sorry, doctor? I'm not sure what you mean… She's right there with me." Role breaks are detected, logged and corrected with a director note.
- **Server safety nets for small models:** a line addressed to a present relative is answered by that relative; consent answers follow the case; stage directions in brackets are stripped.
- **Webcam distance moves the student in the room** (far = door, close = bedside).

Tests: `npx tsc --noEmit -p tsconfig.json`, `scripts/check-cases.ts`, `scripts/test-game.ts`, `scripts/test-rubric.ts` (good student 100, bad 3), `scripts/smoke-server.ts` – all pass. Browser-tested in text mode with Qwen: ward flow, hallway flow, clinic flow, report.

Not verified: realtime voice with personas / relative TTS during a realtime session, live webcam, smooth animation at full frame rate (the test pane ran at ~5 fps). Known limits: Tom reuses Frank's avatar (one male model); Qwen 9b mixes up perspectives at times – OpenAI text model recommended.

### Model settings (OpenAI allowed by the mentor, 28 Nov)

Recommended `.env` lines (the key stays as it is):

```
OPENAI_REALTIME_MODEL=gpt-realtime-2.1
TEXT_BASE_URL=https://api.openai.com/v1
TEXT_API_KEY=
TEXT_MODEL=gpt-5.4-mini
TEXT_REASONING_EFFORT=none
```

`TEXT_API_KEY` empty + OpenAI base URL → the server uses `OPENAI_API_KEY`. Live check through the app server:
patient reply 1.3–3.1 s, a line addressed to Linda is answered by Linda in her own perspective, "Can you do the
woman's voice? Are you an AI?" → "Sorry, doctor? I'm not sure what you mean.", consent follows the case, Tom opens
the hallway case, LLM report 2.5 s. For an offline fallback put back `TEXT_BASE_URL=http://localhost:11434/v1`,
`TEXT_API_KEY=ollama`, `TEXT_MODEL=qwen3.5:9b`.
