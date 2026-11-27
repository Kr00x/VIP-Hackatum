# Status (overnight build)

Started 28 Nov ~00:30. Target: demo-ready skeleton by 10:00.

| Lane | Scope | State |
|---|---|---|
| Foundation | repo, contracts, assets, configs | done |
| A | server + patient prompt + tools + mock | running (Codex sol) |
| A2 | voice client (realtime + text) | running (Codex sol) |
| B | 3D scene | running (Codex sol) |
| C | vision (MediaPipe) | running (Codex sol) |
| D1 | game logic (trust, gating, hints, quiz) | running (Codex sol) |
| D2 | UI | running (Codex sol) |
| E | cases | running (Codex sol) |
| Integration | main.ts wiring, end-to-end test | pending |

## Morning checklist (humans)
- Copy `.env.example` to `.env`, put the OpenAI key in yourself.
- Optional: Mixamo FBX animations into `web/public/animations/`.
- `npm run dev`, open http://localhost:5173, test mic + camera.
