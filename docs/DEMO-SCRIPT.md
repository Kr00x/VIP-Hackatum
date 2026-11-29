# Three-minute judging demo

## Before the demo

- Connect and select the headset microphone; check mute and audio output. Turn on the camera light if showing webcam body language.
- Put `OPENAI_API_KEY`, `OPENAI_REALTIME_MODEL`, `OPENAI_TEXT_MODEL`, and `OPENAI_TRANSCRIBE_MODEL` in `.env` for voice mode.
- Run `npm run dev`; confirm the app opens at `http://localhost:5173` and the case list loads.
- Have a recorded backup video ready. The encounter can fall back to text and keyboard controls.

## Live run (3 minutes)

Use **Sudden Arm and Face Weakness on the Ward** (team-authored fictional case) in **Training**, with voice and webcam available if possible. Speak naturally and allow replies to finish unless the beat asks you to interrupt. Keys are the on-screen encounter shortcuts.

| Time | Presenter says / does | Jury should see |
|---|---|---|
| 0:00–0:20 | Select **Sudden Arm and Face Weakness on the Ward** and click **Review scenario**. Say “This is a fictional case our team wrote. The card tells us what the student is here to do.” | Scenario card with the task, a visitor at the bedside, and the objectives (Training mode only). |
| 0:20–0:40 | Click **Begin encounter**. Introduce yourself, ask the patient “Could you tell me your name?” and ask about the visitor with “Who is this?” | The encounter starts at the bedside. The patient opens with “Apparently my face looked funny. I said it always has.” Name tags appear as the conversation establishes each identity. |
| 0:40–1:12 | “Could you tell me what happened?” Then “You seem to be making light of it. What worries you most about what happened?” Ask “Have you been taking your blood thinner?” When he looks away or hesitates, say “Is there anything about the tablets that feels difficult to tell me?” | Open history question, the patient’s characteristic downplaying, and a visible cue on the sensitive medication topic. Acknowledge the cue and give him space. If trust permits, he can reveal he stopped the blood thinner. |
| 1:12–1:25 | When Frank begins a reply, briefly talk over him: “Sorry to interrupt. I want to make sure I understand what you mean.” | The student interruption is visible in turn-taking/transcript and can affect the interaction. Resume listening. |
| 1:25–1:42 | “Could you show me your teeth in a smile?” Then: “Please hold both arms out in front of you.” | Avatar examination: left facial droop with the smile and left arm drift when arms are held up. |
| 1:42–2:00 | Once the visitor has been introduced as Linda, ask “Would it be okay with you if Linda stayed while we talk about the results?” Wait for his answer and respect his choice. If she is still unidentified, ask who she is first. | The student asks for the patient’s consent before sharing the news with the visitor present. In **Approached in the Corridor**, a man stops you on the way to the ward. Ask “Who are you?” and acknowledge his worry. Offer to let the patient know he is here. Keep medical details private and ask the patient alone whether the visitor may join or receive an update. |
| 2:00–2:35 | “I’m afraid I have difficult news. The tests show that you’ve had a stroke. That means part of the blood supply to your brain was interrupted. You must not drive your truck until the specialists have assessed and cleared you. That may take months.” After his reaction, ask “I can see how much your work matters to you. What worries you most right now?” | Warning shot, diagnosis in plain language, and an emotional response. The student acknowledges the patient’s concern about his work. |
| 2:35–3:00 | End the encounter. Say: “The report gives an overall and phase-by-phase view, with strengths and improvements linked to the teaching references.” | Report: overall and per-phase scores, three strengths and three improvements when populated, Standards checklist with source citations, and Sources list. Explain the rubric is **informed by** the cited standards. |

### Same disease, different patient (if time allows / swap into the start beat)

Say “The first patient downplays what happened. Hannah is calm but confused, and she’s embarrassed when she needs questions repeated. Her medical story comes from a published case report. Her name, personality and dialogue are fictional.” Select **Sudden Left-Sided Weakness on the Ward** and show the scenario page’s provenance, **PMC-Patients (Zhao et al., Scientific Data 2023), PMID 24707268**. To return to the main demo, select **Sudden Arm and Face Weakness on the Ward** again.

## 30 seconds: let the judge try it

“Try one question yourself. Ask the patient what worries him most, then ask him to smile or hold both arms out. You can also ask who the visitor is and whether the patient would like her to stay for the news.” Hand over the mic or let the judge use the encounter text input. The webcam tracks posture and eye contact. In keyboard mode, **S** sits or stands.

## 40 seconds: not just one lucky run

Open `docs/oracle-results.md` and `docs/eval-results.md`. Say: “Across this run, the headline results are **TODO: [number and metric from oracle-results.md]** and **TODO: [number and metric from eval-results.md]**. For each evaluation question, the evaluator cites the published case report it judges against.” Fill both TODOs from those result files before presenting; don’t substitute demo observations or invented metrics.

## Controls to remember

- From the corridor, **E** goes to the patient’s room and **P** goes to a quiet room. In the room, **A** speaks with a visitor in private, **B** returns from an aside, and **H** disinfects hands. Use **S** to sit or stand in keyboard mode and **R** to open the patient record.
- In **Approached in the Corridor**, press **K** to knock at the patient’s door and **E** to open it.
- Invite a relative in or ask one to step out by speaking to them. Sitting and eye contact are demonstrated through the webcam; the keyboard mode offers sit/stand.

## If voice fails

If the voice connection fails, the app falls back to text. Use the encounter text input. If the camera is unavailable, the app falls back to keyboard controls. Use the recorded backup if the app itself is unavailable.
