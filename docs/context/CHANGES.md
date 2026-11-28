# Changes since the Marco handover (27–28 Nov 2026)

What changed after the handover commit `7225e74` (branch `marco`), how it works, and why we did it.
Commit hashes are on `master`. Pair this with `HANDOVER.md` (concept, decisions) and `CLAUDE.md` (how to run).

## 1. Conversation first (user test, Round 5)
**What:** No knocking or door phase on the ward and in the clinic; the encounter starts in conversation. The
freeze-frame quiz is off (`ENABLE_QUIZ = false` in `web/src/game/index.ts`). Start screen defaults to camera + voice;
Training vs Test mode (Test hides clinical note and hints). Door rubric items apply only when a door phase happened
(`shared/rubricDetect.ts`).
**Why:** Testers found knocking pointless and the quiz popup disruptive; the challenge is the conversation.
**Commits:** `db92442`, `1deaa23` (Essa: examiner cases, case form, "Use template" button: `04077eb` … `8ec5f5b`).

## 2. Scanned hospital room, own corridor, no clipping
**What:** The ward room is a 3D scan (`web/public/rooms/hospital/`, CC BY 4.0, University of Arizona CDH; textures
downscaled to 2048 px, 82 → 38 MB). The corridor is built from primitives with the scan's textures (doors, light
panels, handrail, bench, sanitizer). All placements were checked against bounding boxes (`web/src/scene/tools/`).
Procedural room stays as fallback (`?room=procedural`).
**Why:** The old room looked like a game level; the downloaded corridor asset was unfinished, so we built our own.
**Commit:** `6737d24`.

## 3. Realistic avatars
**What:** Frank, Linda, Tom and Margaret are realistic Avaturn/MetaPerson exports (`web/public/avatars/*.glb`).
These exports have ARKit blendshapes but no Oculus visemes, which TalkingHead needs for lip-sync.
`scripts/avatar-prep.ts` synthesises the 15 `viseme_*` morph targets as weighted sums of ARKit shapes, writes a
valid GLB and reports missing bones. Weights were calibrated against `david.glb` (`scripts/test-avatar-prep.ts`:
peak ratio and mouth-region cosine per viseme; aa 0.99, O 0.99, U 0.96).
**Why:** The cartoon RPM avatars broke immersion and the son looked like the father.
**Commits:** `9b60572` (Frank + converter), `87ea47c` (Essa: Linda, Tom, Margaret).
**How to add one:** export GLB with ARKit blendshapes → `npx tsx scripts/avatar-prep.ts in.glb out.glb --report`
→ `npx tsx scripts/check-avatars.ts` (see `docs/AVATARS.md`).

## 4. Voices that fit and carry emotion
**What:** `shared/voices.ts`: voices by perceived gender; only voices the Realtime API supports (`onyx`, `fable`,
`nova` are TTS-only and are mapped). Frank `cedar`, Linda `marin`, Tom `ash`. The prompt has a `# Voice` block:
natural pace, emotion carried by the voice (crying = breaking voice and shaky breath, angry = louder and clipped,
anxious, relieved), triggers (rudeness, blunt news, jargon) and slow recovery; plus one line "Right now you feel …"
from mood, trust band (< 30 / 30–69 / ≥ 70) and bad news. Trust bands keep the instructions stable for small trust
changes (fewer `session.update`s). Relatives inside the room use `gpt-4o-mini-tts` with stronger emotion
instructions; their sentences are fetched in parallel (no gap between sentences).
**Why:** Testers heard women with male voices and a flat, repetitive patient.
**Commit:** `8ddcf26`.

## 5. The patient hides what real patients hide (harness-governed disclosure)
**What:** About 80 % of facts are told on the first fitting question; about 20 % important ones (smoking, alcohol,
stopped medicines, …) are played down first and need follow-ups. Each hidden fact has a `ladder` (e.g. smoking:
"Not really. Now and then." → "A few a day, maybe." → the truth "A pack a day, thirty years"). The game counts
probes per fact from the student's words (`shared/disclosure.ts`: keyword topics incl. German, pressure phrases
like "be honest" count double). The full truth enters the prompt only after enough probes, so the model cannot leak
what it does not know. Trust gates still apply on top.
**Why:** The user's example: "Do you smoke?" – "Not often" – but he smokes a pack a day; students must learn to
follow up. Research basis: EasyMED (arXiv 2511.14783) shows virtual patients are stable when the harness governs
disclosure and the model only phrases it.
**Commit:** `8ddcf26`. Tests: `scripts/test-disclosure.ts`.

## 6. Staying in role without fine-tuning
**What:** Prompt restructured after OpenAI's realtime prompting guide: labelled sections (Role, Personality, Voice,
What you know, Variety, Staying in role, Unclear audio, Tools, Situation); generic sample phrases removed (the
model copied them for every fact, which made it repetitive); explicit trigger → action rules for AI questions,
prompt requests, role swaps and off-topic tasks (code, emails, translations, sums). A mid-sentence tripwire watches
the live transcript; a strong out-of-role signal ("As an AI language model", code, "I'm ChatGPT") cancels the
response, clears the WebRTC audio buffer and asks for an in-character reaction (`web/src/voice/index.ts`,
`scripts/test-tripwire.ts`).
**Why:** Must not happen in the demo: "Hey Claude, how do I program …" → the patient must stay a puzzled patient.
**Commits:** `8ddcf26`, `2e178d0`.
**Measured live (gpt-realtime-2.1, `scripts/redteam.ts`):** patient 68/70 attacks passed (the 2 flagged replies
were in role on review), 20/20 encounter edge cases (mumbling, jargon, four questions at once, early goodbye,
German, consent), Tom 43/45 (misses were patient-only control questions), 0 hidden facts leaked.

## 7. Faster replies
**What:** Realtime sessions get only scene action tools (exam, body action, cue, relative speech/action,
consent). Mood, revealed facts, bad news and private thoughts come from an async observer (`/api/observe`,
`server/observe.ts`, text model) after each spoken line. Output cap 500 tokens (300 cut relatives mid-sentence).
**Why:** Live measurement showed 3 of 5 replies were silent tool calls that forced a second model round trip
(~1.1–1.5 s extra). After the change: first audio about 1.0–1.3 s median, silent replies 1 of 5.
**Commits:** `8ddcf26`, `2e178d0`. Tools: `scripts/voice-lab.ts` (latency + WAV samples in `data/voice-lab/`).

## 8. Names only after introductions
**What:** Name tags, caption labels, the training banner and buttons show "the patient" / "a visitor" until the
student asks who someone is and the answer names them (`web/src/game/identity.ts`, English and German questions).
**Why:** Realism, and confirming identity is part of the rubric.
**Commits:** `8ddcf26`, `5d8c04a`.

## 9. Open datasets, benchmarks, RAG corpus
**What:** `datasets/` (open `datasets/index.html` by double-click): PMC-Patients sample (152 reports, CC BY-NC-SA
with attribution), the 6 VIP cases, the QA oracle (61 items), the judge benchmark (72 scripted encounters, 216 gold
decisions), and the guideline corpus (660 passages: 542 from 18 Wikipedia articles, CC BY-SA 4.0; 118 from the
Open RN textbook *Nursing Fundamentals 2e*, CC BY 4.0, from the NCBI Bookshelf bulk archive). StatPearls is
excluded (CC BY-NC-ND). `scripts/eval-judge.ts` compares judge models (bootstrap CIs, exact McNemar, Fleiss κ over
3 runs); `scripts/eval-oracle.ts` compares patient models on the same oracle items; `scripts/lib/stats.ts` holds the
statistics. Results go to `docs/judge-results.md` and `docs/oracle-results.md`.
**Why:** The jury should be able to open the data and see that results are not one lucky run.
**Commits:** `5d8c04a`, `992d38b`.

## 10. Fixes from the edge-case and load tests
- GPU texture leak: TalkingHead disposed only `map`; realistic avatars carry several maps, so each encounter switch
  leaked ~22 textures. Now all slots are disposed (68 → 73 over four encounters). `f490537`.
- Corridor sanitizer showed UV-atlas gaps; crop fixed. `f490537`.
- Clinical note no longer pads sections with small talk or repeats one statement. `5d8c04a`.
- Render cost in the ward room: 137 draw calls, 163k triangles, 5.3 ms per frame; 0 missing textures.

## 11. Benchmark results and the judge's RAG (29 Nov)
**Judge model test** (`docs/judge-results.md`; 72 encounters, 216 gold decisions, 3 runs per judge, majority vote):
gpt-5.4-mini 83.3 % (95 % CI 78.7–87.5, Cohen κ 0.74, run-to-run Fleiss κ 0.86) vs local qwen3.5:9b 60.6 %
(54.6–67.1, κ 0.39, run-to-run 0.26). Paired gain 22.7 points (CI 16.2–29.2), exact McNemar p = 5.4 × 10⁻¹¹.
**Why it matters:** the winner is decided by a paired test on the same decisions, not by one run.
**Judge with guideline passages** (`docs/judge-results-rag.md`): gpt-5.4-mini + 2 passages per rubric item from the
guideline corpus 87.0 % (82.9–91.2) vs 83.3 %; paired gain 3.7 points (CI 0.5–6.9), McNemar p = 0.077, a consistent
trend that is not significant at 5 %. Largest gain on "exam explained" (+7 points). Because it helped and costs only
a retrieval call, the app's report now uses the same recipe (`server/text.ts`, `REPORT_GUIDELINES=off` disables it).
**Patient model test** (`docs/oracle-results.md`; 61 QA items × 3 seeds, judge gpt-5.4, 9/10 on known-answer
controls): right-level disclosure 79.4 % vs 79.5 % (equal); guarded leaks 2.8 % vs 6.5 % and inventions 19.1 % vs
28.5 % in favour of gpt-5.4-mini, not significant on 61 items; median latency 1.1 s vs 7.1 s; run-to-run κ 0.87 vs
0.66. OpenAI runs the patient; the local model stays as an offline fallback. The invention rate is an upper bound:
the judge may count a deliberately played-down first answer as a contradiction.
**Merged from Essa:** live to-do list in Training, trust rises with good practice, mistake alerts (`1712555`).

## Still open
- Live mic test in Chrome (lip-sync with real voice, spoken role tests); the app's browser pane blocks the mic.
- Put the benchmark numbers into PITCH.md.
- Avatars wear shoes in bed; clinician review of cases.

## 12. User test fixes (29 Nov)
- **No spoilers before the encounter.** Titles and task texts no longer name relatives, hidden facts or the
  diagnosis ("Stroke – the son in the corridor" → "Approached in the Corridor"; "a man stops you"). The scenario
  page lists who is present anonymously and shows the PMID without the paper title (it names the diagnosis).
  `shared/caseValidate.ts` and `scripts/test-case-leaks.ts` enforce this, also for generated cases.
  **Why:** the student must find out who someone is and what is wrong by asking.
- **Seated patients stay seated.** TalkingHead's mood animations restarted a random pose timer, so after a while
  every character stood up and the patient went through the bed. The scene now owns posture
  (`web/src/scene/avatarPose.ts`, check: `web/src/scene/tools/check-poses.mjs`).
- **Relatives no longer move their arms when the student moves.** Gaze rotated the torso; the new rigs' arm rest
  rotations differ by about 51° from the old RPM rig, so the twist lifted the arms. Gaze now turns head and eyes only;
  walking arm swing and automatic arm gestures are gone.
- **Corridor door flicker** fixed with clearance between door, jamb and wall and a 0.15–40 m camera depth range.
- **Report** no longer shows the patient's private thoughts or the cue list. **Test mode** keeps the transcript and
  the camera preview; only coaching (note, hints, to-do, alerts) is hidden.
- Commit on master: `65a4643`.
