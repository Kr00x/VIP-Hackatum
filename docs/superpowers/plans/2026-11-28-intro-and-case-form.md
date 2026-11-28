# Scenario intro clean-up and case form — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide hints in the Test-mode intro, drop the authored-case disclaimers, keep the letter tool on setup only, and give examiners a case form that the generator understands.

**Architecture:** A new `shared/caseForm.ts` holds the form text and its detector, used by the letter tool (insert) and by `server/caseGen.ts` (third input mode `form`). The scenario screen in `web/src/ui/index.ts` gets mode-aware objectives, provenance only for sourced/generated cases, and hides the letter tool.

**Tech Stack:** TypeScript, Vite, Express, tsx + node:assert tests, Playwright e2e (`scripts/e2e-note-letter.py`).

**Spec:** `docs/superpowers/specs/2026-11-28-intro-and-case-form-design.md`

## Global Constraints
- Template labels exactly: `Patient:`, `Setting:`, `Main complaint:`, `Story so far:`, `Diagnosis (hidden from the student):`, `Background:`, `Social and family:`, `Personality:`, `Only tells you once trust is built:`, `Relatives:`, `Examination findings:`, `Bad news to break (optional):`, `Your task:`, `Objectives:`; hints in `[square brackets]`.
- Form mode = 4+ template labels at line starts (case-insensitive), checked before the letter/description rules.
- Form provenance: `{ kind: 'generated', title: 'a case form filled in by the examiner', note: 'Fields left empty were completed by the model.' }`.
- Run `npx tsc --noEmit -p tsconfig.json` and all `scripts/*test*` before every commit (CLAUDE.md). Never commit `.env`.

## Review Focus
1. A real letter with a few colon headings (`Patient:`, `Diagnosis:`, `Background:`) must stay in letter mode → Task 1 test.
2. Without a text model the template button must be disabled like "Generate patient" → Task 3 e2e (note flow runs on the mock).
3. "Use template" with text already in the box must keep that text → Task 3 e2e.
4. Back to setup, switch Test → Training, Review again → objectives appear (scenario is rebuilt per review) → Task 2 e2e.
5. A form written in German → English case with the task translated → Task 4 real-model check (prompt rule in Task 1).

---

### Task 1: Case form module and `form` input mode

**Files:** Create `shared/caseForm.ts`; modify `server/caseGen.ts`; test `scripts/test-examiner.ts`.

**Interfaces:**
- Produces: `CASE_FORM_TEMPLATE: string`, `CASE_FORM_LABELS: readonly string[]`, `isCaseForm(text: string): boolean` (shared/caseForm.ts); `inputMode(text): 'letter' | 'description' | 'form'` (server/caseGen.ts).

- [ ] Step 1: tests in `scripts/test-examiner.ts`: `inputMode(CASE_FORM_TEMPLATE) === 'form'`; a filled form → `'form'`; a "Dear colleague" letter with `Patient:`, `Background:`, `Relatives:` lines → `'letter'`; `generateCase` on a filled form: system prompt matches `/filled in a case form/` and `/Your task.*word for word/`, lacks the letter-only rule, user message starts `Case form from the examiner:`, source title `/case form filled in by the examiner/`, note `/Fields left empty were completed by the model/`.
- [ ] Step 2: run `npx tsx scripts/test-examiner.ts` → FAIL (module missing).
- [ ] Step 3: implement `shared/caseForm.ts` and the `form` mode (rule lines, name rule, user label, provenance).
- [ ] Step 4: run the test → PASS; run all tests + tsc.
- [ ] Step 5: commit.

### Task 2: Scenario intro (objectives, provenance, letter tool)

**Files:** modify `web/src/ui/index.ts`, `scripts/e2e-note-letter.py`, `docs/DEMO-SCRIPT.md`.

- [ ] Step 1: e2e: start screen has no "Team-authored case"; Frank in Training: no "Fictional case written by the team" on the page, no `.vip-provenance`, "Objectives" heading shown, letter tool hidden; "Back to setup" shows it; Frank in Test: no "Objectives" heading; generated card still shows "Generated from a doctor's letter provided by the examiner".
- [ ] Step 2: run e2e → FAIL.
- [ ] Step 3: implement (`options.mode === 'training'` gate; provenance element only for `published_case_report` / `generated`; drop the authored badge; `letter.hidden` on review / back).
- [ ] Step 4: run e2e → PASS; all tests + tsc + build.
- [ ] Step 5: fix the DEMO-SCRIPT provenance cell; commit.

### Task 3: "Use template" button

**Files:** modify `web/src/ui/letterTool.ts`, `web/src/ui/ui.css`, `scripts/e2e-note-letter.py`.

**Interfaces:** Consumes `CASE_FORM_TEMPLATE` (Task 1).

- [ ] Step 1: e2e: with the mock (no text model) "Use template" is disabled; with the fake model: click → box starts with `Patient:` and contains `Your task:` / `Objectives:`, "Generate patient" enabled, selected text is `[name, age, sex]`; with existing text → it is kept at the start; generating a filled form → card "Generated from a case form filled in by the examiner". Fake model answers form requests with a different patient name; the run removes every case it created.
- [ ] Step 2: run e2e → FAIL.
- [ ] Step 3: implement the button (insert below existing text, select first hint, enable Generate), button row CSS.
- [ ] Step 4: run e2e → PASS; all tests + tsc + build.
- [ ] Step 5: commit.

### Task 4: Real-model check and docs

**Files:** modify `scripts/try-examiner-cases.ts`, `README.md`.

- [ ] Step 1: add a filled (German-content) case form input; print whether the task and objectives were kept.
- [ ] Step 2: type-check; README: one line on the template.
- [ ] Step 3: commit; run on the laptop if reachable.
