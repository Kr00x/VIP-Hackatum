# Three-minute live demo: Frank Miller

**Case:** Day One on the Stroke Unit — Frank Miller, 62, long-haul truck driver. Select Training mode, Bedside, Text or Voice, and Keyboard or Camera before starting. This script uses the keyboard simulation so the interaction is reproducible without camera setup.

## Before the demo

- Headset microphone connected and selected; check that it is not muted.
- Camera connected and its light on if demonstrating webcam tracking.
- `.env` contains a working `OPENAI_API_KEY` for voice; otherwise select Text.
- `npm run dev` is running; open <http://localhost:5173> and confirm the case list loads.
- Backup video ready in case the live app or network fails.
- Text fallback ready: select Text on the start screen and type in the message field.
- Select **Day One on the Stroke Unit**, **Training**, **Bedside**, then choose the desired conversation and tracking modes.

## Live script

| Time | Presenter says / does | What the jury should see |
| --- | --- | --- |
| 0:00–0:20 | “This is Frank Miller. He’s a truck driver on his first day after a stroke. The patient responds to both the conversation and how I approach him.” Start the encounter. | Bedside scene, avatar, scenario, and training trust meter. Frank opens: “My wife made me come. Linda reckons my face looks funny. I told her it always has.” |
| 0:20–0:45 | Press `1` to simulate standing at the door. Ask: **“Frank, can you tell me what happened?”** | Door position is reflected in the interaction; the trust meter should fall or a training hint should prompt the presenter to step closer. |
| 0:45–1:05 | Press `3` to move to bedside. Say: **“I’m sorry this has happened. I’d like to understand what worries you most.”** | Trust meter rises from eye-level proximity and empathy. Frank’s concern about losing his licence and job is available to explore. |
| 1:05–1:30 | Ask: **“Can you lift both arms and keep them up for me?”** Then: **“Could you smile?”** | Frank performs the neurological exam on the avatar. The jury should see left arm drift and left facial droop; the presenter can point out the visible deficits. |
| 1:30–1:50 | Say: **“You looked away when we talked about your tablets. What was going through your mind?”** | A patient cue appears (looking away / medication cue) and the training UI shows a hint. At sufficient trust, Frank can disclose that he stopped his blood thinner. |
| 1:50–2:15 | Say: **“The tests show that you had a stroke. You must stop driving your truck until the specialists assess whether it is safe to return. That could take months.”** | Frank reacts with anger about his livelihood. The scene freezes and blurs; a question asks how to read his reaction. |
| 2:15–2:35 | Read the question and choose: **“His anger may be expressing fear about losing his livelihood and independence.”** Then say: **“I can hear how much your work matters. What feels most frightening about this right now?”** | Freeze-frame answer feedback, then the conversation resumes. The report will record the quiz response and whether the student acknowledged his emotions. |
| 2:35–3:00 | “The same question can land differently depending on whether I meet Frank at the door or come to eye level. Trust changes what he feels safe sharing. The record and report make the interaction useful for practice.” | Show the trust meter, uncovered facts, patient record (`R`), and end the encounter to show the feedback report if time allows. |

### Door vs. bedside contrast

For a focused contrast, use the exact same question twice: **“How much do you drink on a typical evening?”** First press `1` and ask it from the door. Then press `3`, offer an empathetic acknowledgement, and ask the same question again at bedside. Frank’s alcohol disclosure is gated at trust 70, so the expected result depends on the trust score; the meter makes that condition visible. Avoid promising a specific answer if trust has not reached the threshold.

## 30-second “let the judge try it” variant

“Pick up the conversation with Frank. First, press `1` and ask him how much he drinks on a typical evening. Now press `3`, make eye contact, and ask the same question again. You can also ask him to raise both arms and watch for the left arm drift.” Give the judge control for the two questions and exam. If they choose voice, offer the headset; Text mode works by typing in the encounter input.

## If voice fails

Switch to **Text** on the start screen (or restart the encounter in Text mode), then type the presenter’s exact lines into the message field. The patient logic, trust, cues, exam, freeze-frame, and report remain available in text mode. If the app itself fails, play the backup video and narrate the same door-to-bedside contrast.
