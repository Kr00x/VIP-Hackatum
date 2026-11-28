# Examiner-Provided Cases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Examiner input (letter or short problem, English or German) becomes a playable patient with the right voice and honest provenance; a script proves it with the real model.

**Architecture:** All generation logic stays in `server/caseGen.ts` (mode detection, prompt variant, voice + provenance post-processing); `CaseSource.kind` gains `generated`; the letter tool shows elapsed time and retry; a standalone script reuses `generateCase`.

**Tech Stack:** TypeScript, tsx + node:assert tests, Playwright e2e (existing `scripts/e2e-note-letter.py`).

**Spec:** `docs/superpowers/specs/2026-11-28-examiner-cases-design.md`

## Global Constraints
- Description mode: text < 600 chars and none of: dear, sehr geehrte, diagnos, befund, anamnese, discharge, referral, entlassung, arztbrief, history of (case-insensitive).
- Voices — female: marin, coral, shimmer, sage; male: cedar, ash, echo, verse. Relatives never share the patient's voice.
- Card text exactly as in the spec.

## Review Focus
1. Two-line German problem ("58-jährige Frau, plötzlicher Kopfschmerz") → description mode (no letter marker) — test in Task 1.
2. Patient sex missing/odd ("X") → still a valid voice from the full list — test in Task 1.
3. Generation fails twice → UI keeps the letter and offers "Try again" — e2e in Task 2.
4. Existing authored/published cases render their card text unchanged — e2e in Task 2.
5. Script without a key → clear message, exit 1, no stack trace — Task 3.

---

### Task 1: Generator — mode, voice, provenance
**Files:** Modify `server/caseGen.ts`, `shared/types.ts` (`CaseSource.kind` + `'generated'`), `shared/caseValidate.ts` (accept `generated`); Test `scripts/test-casegen.ts`.
**Produces:** `inputMode(text: string): 'letter' | 'description'`, `voiceFor(sex: unknown, seed: string, avoid?: string): string`; `generateCase` result has `source: { kind: 'generated', title, note }` and matched voices.
- [ ] Tests: inputMode for a short English problem, a short German problem, a 600+ char letter, a short text with "Dear colleague"; voiceFor F/M/unknown deterministic and `avoid` respected; generated case from a female answer has a female voice, relative voices by body, `source.kind === 'generated'` with the right title per mode; description-mode prompt contains "invent" and not "Every medical fact must come from the letter".
- [ ] Run → FAIL. Implement. Run all test scripts + tsc → PASS. Commit.

### Task 2: Letter tool + scenario card
**Files:** Modify `web/src/ui/letterTool.ts`, `web/src/ui/index.ts` (card text for `generated`), `scripts/e2e-note-letter.py` (failure + retry + card text).
- [ ] e2e: fake model returns garbage → status contains "Try again", letter still in the box; then valid answer → new case selected and its scenario card shows "Generated from"; an authored case still shows "Fictional case written by the team".
- [ ] Run → FAIL. Implement (elapsed seconds, "can take up to a minute", button label "Try again" after failure). Run → PASS. Commit.

### Task 3: Laptop check script
**Files:** Create `scripts/try-examiner-cases.ts` (+ README line).
- [ ] Without key: prints how to set it, exit 1 (run it). With fake TEXT_BASE_URL serving a valid case: prints three rows and exit 0 (run it). Commit.

### Task 4: Verify + deliver
- [ ] Full suite (all test scripts, tsc, fresh-export build, smoke, e2e). Self-review the branch. Bundle to `Downloads\vip`.
