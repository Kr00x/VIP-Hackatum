# Live to-do list, trust for good practice, mistake alerts — design (short)

Requested by Essa, 28 Nov 2026 22:20 ("think about the plan first then execute").

## What
1. **Live to-do list (Training).** A collapsed "To do · N%" panel in the left column lists every rubric item that
   applies to this case. Items turn green when done. Three kinds:
   - *do* items (greet, introduce, onset, ICE, exam, SPIKES steps, safety net, …): open ○ → done ✓ (green).
   - *keep* items (not at the door, no interrupting, eye contact, record not stared at, no standing over, no
     unauthorised disclosure, nothing clinical in the hallway): green ✓ while kept, red ✗ once broken.
   - *report* items (plain language, explaining the exam, involving the relative): judged by the AI in the report;
     shown grey, not counted live.
   Percent = weighted, like the report score, over do + keep items. Bad-news items are on the list from the start
   when the case has bad news (otherwise 100% could be reached before the news is broken).
2. **100% → finish.** When every counted item is green, a green banner says "100% – everything on the list is done"
   with a **Finish interview** button that ends the encounter (same as End encounter). Not automatic, so the student
   is never cut off mid-sentence.
3. **Trust rises with good practice.** Each *do* item that turns green raises trust by +2 (cap +20 per encounter),
   in both modes. Items with their own trust action are not counted twice (introduction, eye level, eye contact).
4. **Mistakes (Training).** A behaviour that lowers trust (looking away, door, standing over, arms crossed, turned
   away, interrupting, staring at the record) or a broken keep item shows a **red box** naming the mistake plus a
   tip, with a short low beep (immediate, quiet, not the hint chime). Per-mistake cooldown 10 s so it never nags.
   These replace the amber hint for the same behaviour.

## Approaches considered
- Pure `liveChecklist(case, log, results)` in shared code, emitted by the game after each live rubric evaluation
  (chosen): unit-testable in node, the UI only renders.
- Computing the list in the UI from `rubric:update` events: duplicates rubric applicability rules in the browser.
- Auto-ending at 100%: rejected, it would cut the student off; the banner button keeps control with the student.

## Constraints
Training-only UI (Test mode shows none of it, no hints). Trust tuning values live in `web/src/game/tuning.ts`.
Run tsc and all `scripts/*test*` before committing (CLAUDE.md).
