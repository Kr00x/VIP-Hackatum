# VIP – Virtual Interview Patient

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
- `shared/` – contracts, patient prompt (`patientPrompt.ts`), tools, disclosure ladder (`disclosure.ts`), voices
  (`voices.ts`), rubric, case validator.
- `server/` – API, patient brain (text + realtime), observer (`observe.ts`), report/judge, guideline retrieval
  (`guidelines.ts`), case generation, RAG.
- `web/src/` – scene (3D), voice (connection + tripwire), vision (webcam), game (trust/flow/rubric/identity), ui.
- `web/public/` – avatars (`*.glb`), scanned room (`rooms/hospital/`, CC BY 4.0).
- `datasets/` – open, browsable data (`index.html`): case-report sample, cases, QA oracle, judge bench, RAG corpus.
- `scripts/` – tests (`test-*.ts`, `check-*.ts`), live tools (`voice-lab.ts`, `redteam.ts`), evals (`eval.ts`,
  `eval-oracle.ts`, `eval-judge.ts`, stats in `lib/stats.ts`), data builders (`scripts/data/`), `avatar-prep.ts`.
- `docs/` – DATA.md, STANDARDS.md, PITCH.md, DEMO-SCRIPT.md, CASES.md, AVATARS.md, VOICE-LAB.md, REDTEAM.md,
  JUDGE-BENCH.md, ORACLE.md, eval results, `evidence-map/` (visual overview page).
- `docs/context/` – the Avelios presentation, the handover (HANDOVER.md) and the change log (CHANGES.md).

## Conventions
- Keep claims honest: the rubric is **informed by** published standards, never "validated/certified". Cases are
  fictional characters whose medical facts follow real, de-identified published case reports (PMC-Patients) or are
  team-authored and await clinician review. No real German doctor's letters exist openly; we do not claim to have them.
- Never commit `.env` or any API key. Large datasets live under `data/raw/` (gitignored).
- Run `npx tsc --noEmit -p tsconfig.json` and the `scripts/*test*` before committing.
- Voices: Realtime voices only (`shared/voices.ts`), matching the person's sex; each person in a case gets a
  different voice.
- Disclosure: a fact the harness has not unlocked must never be in the prompt. New hidden facts get a `ladder`.
- Realtime keeps only scene action tools; bookkeeping (mood, revealed facts, bad news) goes through `/api/observe`.
- New avatars: GLB with ARKit blendshapes → `scripts/avatar-prep.ts` (adds visemes) → `scripts/check-avatars.ts`.
- Dataset licences: only redistribute open-licence data (CC BY / CC BY-SA / CC BY-NC-SA with attribution); no
  NC-ND sources (StatPearls) in `datasets/`.

See `docs/context/HANDOVER.md` for the full concept, decisions, evidence and current status.
