# Scenario intro clean-up and a case form for examiners — design (short)

Approved by Essa on 28 Nov 2026, 19:51 ("do it").

## Why
Feedback after the Round 5 user test: in Test mode the scenario intro gives hints, the authored cases carry a
clumsy "Fictional case written by the team" disclaimer, the letter tool stays on screen after "Review scenario", and
examiners don't know which details a good case needs.

## What
1. **Objectives in Training only.** The scenario screen lists objectives only in Training mode. "Your task" stays in
   both modes.
2. **No authored-case statements.** Remove the "Fictional case written by the team." line, the case file's note under
   it, and the start-screen "Team-authored case" badge. Keep the PMID line (published case reports) and the
   "Generated from …" line (generated cases). Case files keep their notes; only the screen loses them.
3. **Letter tool only on setup.** Hidden when the scenario opens; "Back to setup" shows it again.
4. **"Use template" button** next to "Generate patient". It adds a case form to the box — below any existing text,
   never replacing it — and selects the first [hint] so the examiner can type straight away:
   Patient, Setting, Main complaint, Story so far, Diagnosis (hidden from the student), Background, Social and family,
   Personality, Only tells you once trust is built, Relatives, Examination findings, Bad news to break (optional),
   Your task, Objectives. Hints are in [square brackets].
   The generator recognises a filled-in form (4+ form labels at line starts) as a third input mode, `form`:
   filled fields are binding; empty fields, or fields still showing only their [hint], are completed consistently;
   "Your task" → `studentTask` and each "Objectives" line → one objective, in the examiner's words (translated to
   English if needed); the patient name from the form is used if given. Card: "Generated from a case form filled in
   by the examiner. Fields left empty were completed by the model."

## Approaches considered
- **Form as a third mode (chosen).** Letter mode forbids invented facts, description mode invents freely; a form
  needs both (binding where filled, invented where empty).
- Treat the form as a description: under 600 characters only when empty; a filled form would fall into strict letter
  mode and the empty fields could not be completed.
- Copy task/objectives into the case in code: breaks translation of German entries and needs rubric ids per line;
  the model keeps the wording, and the laptop check reports whether it did.

## Constraints
Template text lives in one shared module used by the UI and the generator. Honest provenance stays (CLAUDE.md).
Tests first; `npx tsc --noEmit -p tsconfig.json` and all `scripts/*test*` pass before committing.
