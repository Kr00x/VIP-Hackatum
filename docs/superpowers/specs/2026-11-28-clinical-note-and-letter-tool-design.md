# Clinical note + letter-to-patient tool — design (short)

Date: 28 Nov 2026 · Approved by Essa in chat · Branch: `feature/trading-bot-fixes` (on top of Kilian's `feature/trading-bot`)

## Intent
Stand out to Avelios (hospital software) with the two "nice to have" items from the brief:
structured patient-history extraction, and a tool for teachers to create new patients.

## Goals
1. **Live clinical note (training mode).** A collapsible "Clinical note" panel in the encounter HUD fills in
   while the student talks: presenting complaint, history of presenting complaint, past history, medications,
   social history, family history, ideas/concerns/expectations. Only from what the patient or a relative said.
2. **Note vs case file in the report** (both modes): each case fact captured / missed; note lines the case file
   does not support are flagged for checking.
3. **Letter → new case** on the start screen: paste a doctor's letter, get a validated case in Kilian's schema,
   saved and selected in the list.

## Non-goals
Editing generated cases in the UI; avatars for generated cases beyond the existing models; FHIR export.

## Anti-goals
The note must never slow the conversation (runs in the background, off the voice path). The note must never
show facts the patient has not said (no peeking at the case file). Generation must never overwrite a case.

## Approaches considered
- **Note source.** (a) LLM extraction from the transcript — real extraction, what Avelios cares about;
  (b) deterministic from `reveal_fact` tool calls — free and offline but only echoes the case file;
  **picked: (a) with (b) as the fallback** when no text model is configured (mock) or the call fails.
- **Comparison.** (a) second LLM call; (b) deterministic keyword overlap (same `keywords()` helper the
  heuristic report uses). **Picked (b):** no extra cost or latency, explainable.
- **Case generation.** (a) free-form JSON then validate + one repair attempt; (b) build a case field by field.
  **Picked (a)** using an existing case as the template, the rubric id list, and Kilian's validator.

## Decided how
- Server: `POST /api/note` `{ caseId, transcript }` → `{ note: ClinicalNote, source: 'llm' | 'facts' }`.
  `POST /api/cases/generate` `{ letter }` → `{ id }` (503 without a text model; 422 when still invalid after repair).
- Validator moves from `scripts/check-cases.ts` to `shared/caseValidate.ts`; the script imports it unchanged in behaviour.
- Client: training mode shows the panel (collapsed by default, badge with item count); refresh after each patient
  or relative turn, debounced, one request in flight. Test mode: one note request at the end for the report.
- Report: new section "Clinical note vs case file".
- Limits: letter ≤ 8000 chars; generated id slugified + suffixed if taken; transcript capped at the last 60 turns.

## Left to the builder
Exact prompt wording, panel styling (follow Kilian's `vip-panel` styles), debounce timing.

## Calls Claude made (check while reading)
Comparison shown in test mode too; panel collapsed by default; generated cases reuse the existing avatar for the
patient's sex; generated cases use `knock_enter` / bed setting unless the letter clearly describes a clinic visit.
