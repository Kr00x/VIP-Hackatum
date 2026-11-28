# Examiner-provided cases — design (short)

Date: 28 Nov 2026 · Approved by Essa in chat ("run this") · Branch `feature/examiner-cases` from `master` (f565d11)

## Intent
Judges may hand us their own case. Make "Create a patient from a doctor's letter" hold up for that: short problem
descriptions as well as full letters (English or German), the right voice, honest waiting, and a way to check it with the
real model before the judging.

## Goals
1. **Short-input mode.** Input that is clearly a problem description, not a letter, lets the model invent the rest of
   the history so it fits; letters keep "every fact from the letter". The scenario card says which happened.
2. **Voice matched to sex**, deterministic, for the patient and for relatives (relatives never share the patient's voice).
3. **Honest wait:** status says it can take up to a minute and counts seconds; on failure the reason plus "Try again",
   letter kept.
4. **Laptop check:** `npx tsx scripts/try-examiner-cases.ts` runs a full English letter, a two-line problem and a German
   letter through the real text model (from `.env`), validates each, prints name, sex, voice, mode, facts and time, writes
   no files; exit code 1 if any fails.

## Non-goals / anti-goals
No change to how cases are chosen or played. Never claim a description-mode case is based on a real letter.

## Approaches
- Detection: (a) length + letter markers heuristic, (b) ask the model to classify first. **(a)**: free, instant,
  testable. Rule: description mode when the text is under 600 characters and has no letter markers
  (dear, sehr geehrte, liebe kolleg, discharge summary/letter, referral letter, entlassungsbrief, arztbrief, kind regards,
  mit freundlichen). Final review dropped clinical words (history of, diagnosis, befund, anamnese): examiners use them in
  short problems too.
- Provenance: (a) reuse `authored` with a note, (b) new kind `generated`. **(b)**: the card would otherwise say
  "written by the team". Card text: "Generated from a doctor's letter provided by the examiner." / "Generated from a short
  problem description; the rest of the history was invented by the model to fit it."
- Voice: override whatever the model wrote. Female: marin, coral, shimmer, sage; male: cedar, ash, echo, verse; index from
  a hash of the case id.

## Calls Claude made
Threshold 600 characters; voices lists above; the check script uses the server's text-model settings from `.env`.
