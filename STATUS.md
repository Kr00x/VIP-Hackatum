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
| EV | evaluation bot (pitch numbers) | running (Codex sol) |
| DOC | README + demo script | running (Codex luna) |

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
