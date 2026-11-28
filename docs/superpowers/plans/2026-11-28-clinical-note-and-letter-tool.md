# Clinical Note + Letter-to-Patient Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live clinical note (training mode, collapsible) compared against the case file in the report, and a start-screen tool that turns a pasted doctor's letter into a validated case.

**Architecture:** Server owns extraction, comparison and generation (`server/note.ts`, `server/caseGen.ts`) and calls the existing OpenAI-compatible text backend through one new `ask()` method; deterministic fallbacks keep both offline-safe. The browser gets two self-contained UI modules (`web/src/ui/notePanel.ts`, `web/src/ui/letterTool.ts`) wired through the existing `UiDeps` pattern, plus a report section.

**Tech Stack:** TypeScript, Express 5, Vite, tsx test scripts with `node:assert`, Playwright (headless e2e only).

**Spec:** `docs/superpowers/specs/2026-11-28-clinical-note-and-letter-tool-design.md`

## Global Constraints

- Note sections, in this order and with these labels: Presenting complaint · History of presenting complaint · Past medical history · Medications · Social history · Family history · Ideas, concerns, expectations.
- The note uses only what the patient or a relative said; never the case file directly (fallback uses facts the patient revealed or spoke).
- Letter ≤ 8000 characters; transcript sent to the note endpoint capped at the last 60 turns.
- Generated case ids: slug of the patient name/title, suffixed `-2`, `-3`… if taken; files written with flag `wx` (never overwrite).
- Note requests never block the conversation: debounced, one in flight, failures ignored (fallback shown).
- `POST /api/cases/generate` → 503 without a text backend, 422 when the case is still invalid after one repair attempt, 413 for letters over the cap.
- Panel: training mode only, collapsed by default, summary shows the item count. Report comparison in both modes.

## Review Focus

1. Model returns non-JSON or wrong shape for the note → fallback note, no crash (test in Task 2).
2. Model returns a case with an id that already exists / path characters in the id → slugified, suffixed, never overwrites (test in Task 3).
3. Student ends the encounter with zero turns → empty note, report section shows 0 % captured without errors (test in Task 2).
4. Note line about something not in the case file (e.g. "Allergic to penicillin") → listed as unsupported, not as a captured fact (test in Task 2).
5. Generation requested twice quickly / letter empty → button disabled while running; empty letter rejected with 400 (test in Task 3).

---

### Task 1: Shared note types + validator module

**Files:**
- Create: `shared/note.ts`, `shared/caseValidate.ts`
- Modify: `scripts/check-cases.ts` (import `validateCase`, keep the file loop), `shared/types.ts` (`SessionLog.note?`, `Report.noteCheck?`)

**Interfaces:**
- Produces (`shared/note.ts`): `NOTE_SECTIONS` (readonly tuple `'presenting_complaint' | 'hpi' | 'past_history' | 'medications' | 'social' | 'family' | 'ice'`), `NoteSection`, `NOTE_LABELS: Record<NoteSection, string>`, `ClinicalNote = Record<NoteSection, string[]>`, `emptyNote(): ClinicalNote`, `noteItemCount(n: ClinicalNote): number`, `NoteRequest { caseId: string; transcript: TranscriptTurn[]; revealedFactIds?: string[] }`, `NoteResponse { note: ClinicalNote; source: 'llm' | 'facts' }`, `NoteCheck { facts: { id: string; text: string; section: NoteSection; captured: boolean; line?: string }[]; unsupported: { section: NoteSection; line: string }[]; coverage: number /* 0..100 */ }`.
- Produces (`shared/caseValidate.ts`): `validateCase(value: unknown, id: string): asserts value is CaseFile` — moved verbatim from the script.

- [ ] Step 1: `npx tsx scripts/check-cases.ts` prints three `OK` lines (baseline).
- [ ] Step 2: Move `validateCase` + helpers to `shared/caseValidate.ts`; script imports it.
- [ ] Step 3: Run `npx tsx scripts/check-cases.ts` → same three `OK` lines; `npx tsc --noEmit -p tsconfig.json` exit 0.
- [ ] Step 4: Commit `refactor: move case validator to shared/caseValidate.ts; add note types`.

### Task 2: Note extraction + comparison (server)

**Files:**
- Create: `server/note.ts`, `scripts/test-note.ts`
- Modify: `server/text.ts` (add `ask(messages: { role: 'system' | 'user'; content: string }[], opts?: { json?: boolean; timeoutMs?: number }): Promise<string>` to the returned backend), `server/index.ts` (`POST /api/note`; `/api/report` attaches `noteCheck` when `log.note` is present)

**Interfaces:**
- Consumes: Task 1 types; `keywords()` from `server/keywords.ts`.
- Produces: `noteMessages(c: CaseFile, transcript: TranscriptTurn[])`, `parseNote(text: string): ClinicalNote | undefined`, `noteFromFacts(c: CaseFile, transcript: TranscriptTurn[], revealedFactIds: string[]): ClinicalNote`, `compareNote(c: CaseFile, note: ClinicalNote): NoteCheck`, `sectionOf(fact: CaseFact): NoteSection` (complaint → hpi, first critical complaint → presenting_complaint, history → past_history, medication → medications, social → social, concern → ice; ids/text mentioning mother/father/family → family).

- [ ] Step 1: Write `scripts/test-note.ts` asserting:
  - `parseNote('not json')` → `undefined`; `parseNote('{"medications":"x"}')` → `undefined` (wrong shape).
  - `noteFromFacts(stroke, [], ['stopped_blood_thinner'])` puts a line in `medications`; with `[]` → `noteItemCount` 0.
  - `compareNote(stroke, note with medications ['Stopped his blood thinner a few months ago'])` → fact `stopped_blood_thinner` captured; `compareNote(stroke, emptyNote()).coverage` → 0.
  - `compareNote` lists `'Allergic to penicillin'` under `unsupported`.
  - End to end with a fake chat-completions server: `/api/note` path via `noteFor(backend, c, req)` returns `source: 'llm'` with the parsed note; when the fake returns garbage → `source: 'facts'`.
- [ ] Step 2: Run `npx tsx scripts/test-note.ts` → FAIL (module missing).
- [ ] Step 3: Implement `server/note.ts` + `noteFor(backend | undefined, c, req): Promise<NoteResponse>` and `ask()`; route `POST /api/note` (400 without caseId/transcript array).
- [ ] Step 4: Run test → PASS; run all existing test scripts → PASS.
- [ ] Step 5: Commit `feat: live clinical note extraction and case-file comparison`.

### Task 3: Letter → case generation (server)

**Files:**
- Create: `server/caseGen.ts`, `scripts/test-casegen.ts`
- Modify: `server/index.ts` (`POST /api/cases/generate`)

**Interfaces:**
- Consumes: `validateCase` (Task 1), `ask()` (Task 2), `RUBRIC` ids from `shared/rubric.ts`.
- Produces: `slugId(name: string, taken: Set<string>): string`, `generateCase(ask: TextAsk, letter: string, examples: CaseFile[], taken: Set<string>): Promise<CaseFile>` (throws `CaseGenError` with `status` 400/413/422).

- [ ] Step 1: Write `scripts/test-casegen.ts` asserting:
  - `slugId('Frank Miller', new Set(['frank-miller']))` → `'frank-miller-2'`; `slugId('../../etc', new Set())` → `'etc'`.
  - fake ask returning a valid case (an example with a new patient name) → result passes `validateCase`, id is a fresh slug, avatar copied from an example of the same sex.
  - fake ask returning an invalid case first, a valid one second → succeeds after one repair (ask called twice; second prompt contains the validator message).
  - fake ask returning invalid twice → throws status 422.
  - empty letter → 400; 8001 characters → 413.
- [ ] Step 2: Run → FAIL (module missing).
- [ ] Step 3: Implement; route writes `cases/<id>.json` with flag `wx`, returns `{ id }`; 503 without text backend.
- [ ] Step 4: Run test → PASS; all test scripts → PASS.
- [ ] Step 5: Commit `feat: generate a case from a doctor's letter`.

### Task 4: Browser — note panel, letter tool, report section

**Files:**
- Create: `web/src/ui/notePanel.ts`, `web/src/ui/letterTool.ts`, `scripts/e2e-note-letter.py` (Playwright)
- Modify: `web/src/ui/index.ts` (`UiDeps.getNote`, `UiDeps.generateCase`; panel in the training branch; letter tool under the start form; `listCases(preferredId?)`), `web/src/main.ts` (deps; final note → `log.note` before `/api/report`), `web/src/ui/report.ts` (section "Clinical note vs case file"), `web/src/ui/ui.css`

**Interfaces:**
- Consumes: `NoteRequest`/`NoteResponse`/`NoteCheck`/`NOTE_LABELS` (Task 1); `/api/note`, `/api/cases/generate`.
- Produces: `createNotePanel(o: { caseFile: CaseFile; getNote: (r: NoteRequest) => Promise<NoteResponse> }): { element: HTMLDetailsElement; dispose(): void }`; `createLetterTool(o: { enabled: boolean; generate: (letter: string) => Promise<{ id: string }>; onCreated: (id: string) => void }): HTMLDetailsElement`.

- [ ] Step 1: Write the e2e script: (a) mock text mode, training, ward case → knock, enter, send 3 typed questions → panel summary count > 0 and a medication/complaint line visible → end → report contains "Clinical note vs case file"; (b) with `TEXT_BASE_URL` pointing at a fake server that returns a valid case → open letter tool, paste letter, Generate → new case card selected.
- [ ] Step 2: Run → FAIL (panel missing).
- [ ] Step 3: Implement modules + wiring + CSS (reuse `vip-panel`).
- [ ] Step 4: Run e2e → PASS; `npx tsc --noEmit -p tsconfig.json` exit 0; fresh-export `vite build` exit 0; all test scripts PASS.
- [ ] Step 5: Commit `feat: clinical note panel, letter tool and report comparison`.

### Task 5: Verify + deliver

- [ ] Run the full suite (type check, every `scripts/test-*.ts`, `check-cases`, smoke-server against a fresh export, both e2e flows); fix anything red.
- [ ] Bundle `^origin/feature/trading-bot feature/trading-bot-fixes` to the user's `Downloads\vip` folder; give push commands.
