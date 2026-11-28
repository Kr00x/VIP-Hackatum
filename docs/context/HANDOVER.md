# VIP – full handover and context

For a teammate joining mid-hackathon (Marco). This is the honest state: what it is, what we decided, what is real,
what is built, what is left. Pair it with `CLAUDE.md` (how to run) and `Avelios_Presentation.pdf` (the challenge).
**Updated 28 Nov:** everything changed since the first handover, with how and why, is in `CHANGES.md` next to this file.

## The challenge (Avelios, HackaTUM Nov 2026)
Simulated-patient actors are the bottleneck in medical training. Build a virtual patient students can **talk** to:
a believable medical background story, a distinct personality with emotion in the voice, a conversation that reveals
facts only when asked, and a working demo. Judged on: naturalness (fast, stays in character), medical consistency
(no invented or contradictory facts), personality (two patients with the same disease feel different), and a demo
that works. Explicitly **not needed**: login, polished UI, business plan or pitch slides. Nice-to-have: structured
patient-history extraction, feedback after the talk, a teacher tool to create cases, an avatar. Full brief in the PDF.

## Our concept (what makes us stand out)
- Not voice-only: a **3D room** (a real scanned hospital room plus our own corridor) with realistic avatars. The
  encounter starts in conversation at the bedside or desk, or a relative stops you in the corridor.
- **The patient behaves like one**: about 80 % of facts come on the first fitting question, about 20 % important
  ones (smoking, alcohol, stopped medicines) are played down and need follow-ups; the harness, not the model,
  decides what may be said. Emotion is in the voice (crying, anger, relief).
- **The patient watches**: a webcam reads body language (eye contact, distance, eye level). Standing over the patient
  while breaking bad news, or reading the record instead of looking at them, costs marks.
- **Relatives + confidentiality**: a relative can be present and speak with their own voice; you must get the
  patient's consent before sharing, and never disclose in a corridor. This is real clinical/legal ground.
- **A feedback coach** grounded in published standards (Calgary-Cambridge, SPIKES, NURSE, WHO hand hygiene, FAST),
  every rubric item cites its source in the report.
- **Proof, not vibes**: cases come from real, de-identified published case reports (with the PMID on the case card),
  and an evaluation harness shows the patient behaves correctly "beyond one lucky demo run" — the evaluator itself
  cites the passage it judges against.

## Key decisions (and why)
- **Realism over features.** A neurology inpatient never walks out or stands up on their own; at low trust the patient
  *withdraws in place* (turns away, short answers, asks for a break). We cut unrealistic/confusing features.
- **Orientation first, but no free names.** One line telling the student where they are and what to do, few
  buttons; social actions happen by speaking, body language comes from the camera. Name tags and caption names
  appear only after the student asks who someone is (identity is part of the rubric).
- **Conversation first.** No knocking ritual, no quiz popup (user test, Round 5).
- **Models.** OpenAI Realtime (`gpt-realtime-2.1`) for voice, `gpt-5.4-mini` for text/patient/eval/report/observer,
  `gpt-4o-mini-tts` for relatives in the room; local Qwen via Ollama as an offline fallback. Latency tuned: minimal
  reasoning + semantic turn detection; Realtime gets only scene action tools, bookkeeping runs in an async observer.
- **Role lock without fine-tuning.** Structured prompt (OpenAI realtime guide), facts gated by the harness (EasyMED
  idea), a mid-sentence tripwire, and a live red-team suite that proves it.
- **Honesty.** The rubric is *informed by* standards, never "validated/certified". Cases are fictional characters
  whose medical facts follow a real published report, or are team-authored pending clinician review.

## Data and evidence (all public, verifiable – see docs/DATA.md)
- **Cases:** PMC-Patients (Zhao et al., Scientific Data 2023), ~167k de-identified published case reports,
  CC BY-NC-SA 4.0. We filter adult stroke/TIA reports and turn each one into a validated case with its PMID,
  provenance and fact-tagged source passages. Shipped so far: 3 generated from real reports (Hannah Collins,
  Gregory Hale, Claire Donnelly) + 3 team-authored (Frank Miller ×2, Margaret Hughes).
- **Realistic student questions / QA oracle:** MTS-Dialog (CC BY 4.0) doctor turns + templates.
- **Standards (cited, paraphrased, never pasted):** Calgary-Cambridge (Kurtz 2003), SPIKES (Baile 2000),
  NICE NG128, AHA/ASA 2019, StatPearls, WHO.
- **Not used:** real German Arztbriefe (none open – privacy), MIMIC-IV-Note (credentialing + DUA forbids LLM APIs).
  GraSCCo (synthetic German) code path exists but is not in the pitch.

## What is built (on `master`)
- 3D encounter: ward room (scan), clinic desk, corridor, side room; name tags after introductions; realistic avatars.
- Voice patient (Realtime) + text fallback; role safety (no jailbreak); selective disclosure (trust-gated, withheld
  facts kept out of the prompt entirely); relatives speak via TTS with visible emotion; FAST exam on the avatar.
- Confidentiality/consent flow (the freeze-frame quiz exists but is switched off after the user test).
- 40-item standards rubric with per-item citations; report with overall + per-phase scores, 3 strengths /
  3 improvements, patient's private thoughts, and a Sources list.
- PMC case-generation pipeline (`scripts/data/`), QA oracle (`cases/oracle/`), RAG grounding, and a paired
  no-RAG vs RAG evaluation whose judge cites its evidence.
- Evaluation numbers on `gpt-5.4-mini` (12 runs, 96 turns): 0.0% disclosure violations, 3.3% invented facts,
  1.1% contradictions, 0% out-of-character, median latency 2.24 s (p90 4.09 s). Overnight Qwen run kept for comparison.
- Docs: DATA.md, STANDARDS.md, PITCH.md (4-min script + judge Q&A), DEMO-SCRIPT.md, CASES.md, eval results.
- 8 photorealistic synthetic avatar portraits generated with FLUX/RealVisXL on a DGX Spark GPU (not real people).

### Added 27–28 Nov (details in `CHANGES.md`)
- Scanned hospital room + own corridor; realistic avatars for Frank, Linda, Tom, Margaret with synthesized visemes.
- Gender-correct Realtime voices, emotion block in the prompt, trust bands, mood line.
- Harness-governed disclosure (80 % direct / 20 % hidden with ladders), identity-gated names, tripwire.
- Live measurements: role-break attacks 68/70 (both flagged replies were in role on review), edge cases 20/20,
  0 leaks, first audio ~1.0–1.3 s, render 5.3 ms/frame, texture leak fixed.
- `datasets/` with viewer, judge benchmark, paired oracle eval, guideline corpus (Wikipedia + Open RN textbook).

## What is left (status)
- [x] Realistic avatars for Frank/Linda/Tom/Margaret (Avaturn/MetaPerson + `scripts/avatar-prep.ts`).
- [ ] Finish the judge and oracle model comparisons (OpenAI vs qwen3.5:9b) and judge with vs without RAG; put the
      numbers into PITCH.md; wire the guideline corpus into the app's report only if it helps.
- [ ] Test live voice + webcam on the demo laptop in Chrome; record a backup video.
- [ ] Mentor/clinician review of the cases; double-check the standards citations before slides.
- [ ] Claire Donnelly and Hannah Collins were generated from the same PMID (24707268); regenerate one for variety.

## Pitch angle (details in docs/PITCH.md)
Hook with Avelios' own problem (actors are the bottleneck). Live demo: knock → downplaying patient → cue → fact
only with trust → interrupt the patient mid-sentence → FAST exam → bad news with the wife present + consent →
report with cited standards. Then "not just one lucky run": provenance on the case card, rubric citations, the
evaluation table, and local-vs-cloud model comparison. What's next: a hospital's own letters via Avelios OS,
on-prem on a local GPU; a teacher case creator.
