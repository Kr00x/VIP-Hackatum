# VIP – Virtual Interview Patient

> Branch `marco-alternative`: how to run it, which models it uses and how the patient logic works is described in [docs/ALTERNATIVE.md](docs/ALTERNATIVE.md). The notes below are the team's working instructions (state of 28 Nov); where they differ, the branch documentation applies.

Avelios challenge at HackaTUM (Nov 2026). A virtual neurology patient that medical students practise
history-taking and breaking bad news with: OpenAI Realtime voice, a 3D room with avatars, webcam body-language
reading, relatives and confidentiality, and a standards-based feedback report. Tagline: *"Real patients don't
just listen. They watch."*

## Run it
```
npm install
# copy .env.example to .env and set:
#   OPENAI_API_KEY=sk-...
#   OPENAI_REALTIME_MODEL=gpt-realtime-2.1
#   TEXT_BASE_URL=https://api.openai.com/v1
#   TEXT_API_KEY=            (empty -> uses OPENAI_API_KEY)
#   TEXT_MODEL=gpt-5.4-mini
#   TEXT_REASONING_EFFORT=none
npm run dev        # server :8787, web :5173, open http://localhost:5173
```
Offline fallback: set TEXT_BASE_URL=http://localhost:11434/v1, TEXT_API_KEY=ollama, TEXT_MODEL=qwen3.5:9b.
Without a key the app still runs on a scripted mock patient in text mode.

## Stack
Vite + vanilla TypeScript (`web/`), Node/Express via tsx (`server/`), three.js + TalkingHead avatars + HeadAudio
lip-sync, MediaPipe for webcam body language, OpenAI Realtime over WebRTC (brokered by the server so the key never
reaches the browser). Browser modules talk only through the typed bus (`web/src/bus.ts`); contracts in `shared/types.ts`.

## Where things are
- `cases/*.json` – the patient cases (the "oracle" ground truth). `cases/oracle/*.json` – QA test items.
- `shared/` – contracts, patient prompt, tools, rubric, case validator.
- `server/` – API, patient brain (text + realtime), report/judge, case generation, RAG.
- `web/src/` – scene (3D), voice (connection), vision (webcam), game (trust/flow/rubric), ui.
- `scripts/` – tests (check-cases, test-game, test-rubric, test-prompt, test-latency, test-oracle, test-casegen),
  eval (`eval.ts`, `eval-oracle.ts`), case generation (`scripts/data/`).
- `docs/` – DATA.md (provenance), STANDARDS.md (rubric sources), PITCH.md, DEMO-SCRIPT.md, CASES.md, eval results.
- `docs/context/` – the Avelios challenge presentation and the full handover (HANDOVER.md).

## Conventions
- Keep claims honest: the rubric is **informed by** published standards, never "validated/certified". Cases are
  fictional characters whose medical facts follow real, de-identified published case reports (PMC-Patients) or are
  team-authored and await clinician review. No real German doctor's letters exist openly; we do not claim to have them.
- Never commit `.env` or any API key. Large datasets live under `data/raw/` (gitignored).
- Run `npx tsc --noEmit -p tsconfig.json` and the `scripts/*test*` before committing.

See `docs/context/HANDOVER.md` for the full concept, decisions, evidence and current status.
