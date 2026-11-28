# Live to-do list, trust for good practice, mistake alerts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Training mode shows a live to-do list toward 100% with a finish banner, red mistake alerts with a beep, and trust rises with good practice.

**Architecture:** A pure `liveChecklist()` in `shared/liveChecklist.ts`; the game (`web/src/game/index.ts`) emits `checklist:update` and `mistake` and bumps trust on newly met items; the UI (`web/src/ui/index.ts`, new `checklistPanel.ts`, `hintSound.ts`) renders them in Training only.

**Tech Stack:** TypeScript, tsx + node:assert tests, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-11-28-live-checklist-and-mistakes-design.md`

## Global Constraints
- Trust bump `tuning.goodPracticeTrust = 2`, cap `tuning.goodPracticeTrustCap = 20`; mistake cooldown `tuning.mistakeCooldownMs = 10_000`.
- Keep items: not_from_door, record_not_staring, no_interrupting, no_standing_over, no_unauthorized_disclosure, no_hallway_details, eye_contact. Report items: detect `llm`. No double trust for introduce_name_role, eye_level, eye_contact.
- Training-only UI; Test mode unchanged. tsc + all `scripts/*test*` before every commit.

## Review Focus
1. Bad-news case before the news: bad-news items listed, not 100% → test-checklist.
2. A keep item broken live → red and percent below 100 → test-checklist.
3. Test mode emits no mistakes and shows no list → test-game + e2e.
4. Several items met in one evaluation → each bumps once, total capped → test-game.
5. Repeated looking away → one red box per 10 s → test-game.

---

### Task 1: `liveChecklist()` and event types
**Files:** create `shared/liveChecklist.ts`, `scripts/test-checklist.ts`; modify `shared/types.ts`.
**Produces:** `liveChecklist(c: CaseFile, log: SessionLog, results: RubricResult[]): LiveChecklist` with `{ items: { id, label, hint, kind: 'do'|'keep'|'report', status: 'done'|'open'|'kept'|'missed'|'report' }[], percent: number, complete: boolean }`; events `'checklist:update': LiveChecklist`, `'mistake': { text: string; tip?: string }`.
- [ ] tests → RED → implement → GREEN → suite → commit.

### Task 2: Game wiring
**Files:** modify `web/src/game/index.ts`, `web/src/game/tuning.ts`; test `scripts/test-game.ts`.
- [ ] tests (checklist emitted at start and on change; +2 per newly met do item, capped; mistake on negative action in Training only with cooldown; mistake on a rubric miss) → RED → implement → GREEN → suite → commit.

### Task 3: UI
**Files:** create `web/src/ui/checklistPanel.ts`; modify `web/src/ui/index.ts`, `web/src/ui/hintSound.ts`, `web/src/ui/ui.css`; test `scripts/e2e-note-letter.py`.
- [ ] e2e (list with percent in Training, absent in Test; key 6 → red box "Crossed arms") → RED → implement → GREEN → suite + build → commit.
