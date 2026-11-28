# Three-minute judging demo

## Before the demo

- Connect and select the headset microphone; check mute and audio output. Turn on the camera light if showing webcam body language.
- Put `OPENAI_API_KEY`, `OPENAI_REALTIME_MODEL`, `OPENAI_TEXT_MODEL`, and `OPENAI_TRANSCRIBE_MODEL` in `.env` for voice mode.
- Run `npm run dev`; confirm the app opens at `http://localhost:5173` and the case list loads.
- Have a recorded backup video ready. Keep **Text** and **No camera (keys)** available as fallbacks.

## Live run (3 minutes)

Use **Day One on the Stroke Unit — Frank Miller** (team-authored fictional case), **Training**, **Bed**, **Voice**, and **Camera** if available. The exact dialogue below is for the patient; speak naturally and allow his replies to finish unless the beat asks you to interrupt. Keys are the on-screen encounter shortcuts.

| Time | Presenter says / does | Jury should see |
|---|---|---|
| 0:00–0:20 | On the start screen select Frank. Say: “This card tells us where the medical story comes from and what this encounter is asking the student to do.” Start. | Scenario card with the task and the objectives (Training mode only). Frank is team-authored: do not describe him as sourced from a real report. |
| 0:20–0:40 | Press **K** to knock; wait for an answer, then **E** to enter. | Door/room transition, name tags, Frank in bed, and Linda visually distinct beside him. |
| 0:40–1:12 | “Frank, could you tell me what happened?” Then “You seem to be making light of it. What worries you most about what happened?” Ask: “Have you been taking your blood thinner?” When he looks away or hesitates, say: “I noticed you looked away just then. Is there anything about the tablets that feels difficult to tell me?” | Open history question; Frank’s characteristic downplaying; a visible cue on the sensitive medication topic. Acknowledge the cue and give him space. If trust permits, he can reveal he stopped the blood thinner; don’t promise a disclosure before the trust gate is met. |
| 1:12–1:25 | When Frank begins a reply, briefly talk over him: “Sorry to interrupt. I want to make sure I understand what you mean.” | The student interruption is visible in turn-taking/transcript and can affect the interaction. Resume listening. |
| 1:25–1:42 | “Could you show me your teeth in a smile?” Then: “Please hold both arms out in front of you.” | Avatar examination: left facial droop with the smile and left arm drift when arms are held up. |
| 1:42–2:00 | Say: “Would it be okay with you if Linda stayed while we talk about the results?” Wait for his answer. | Consent is asked before discussing the news with Linda present. If using **Stroke – the son in the corridor**, do not disclose there; say to Tom: “I can see you’re worried. I can’t discuss Frank’s health here in the corridor. Let me ask him whether he wants you involved.” Use **P** for a quiet room. |
| 2:00–2:35 | “I’m afraid I have difficult news. The tests show that you’ve had a stroke. That means part of the blood supply to your brain was interrupted. You must not drive your truck until the specialists have assessed and cleared you; that may take months.” Then, after his reaction: “I can see how much your work matters to you. What worries you most right now?” | Warning shot, diagnosis in plain language, and Linda’s emotional response. For this severe-news case, the freeze-frame question appears once. Answer it on screen; do not imply this is a clinical diagnosis or certification. |
| 2:35–3:00 | End the encounter. Say: “The report gives an overall and phase-by-phase view, with strengths and improvements linked to the teaching references.” | Report: overall and per-phase scores, three strengths and three improvements when populated, Standards checklist with source citations, and Sources list. Explain the rubric is **informed by** the cited standards. |

### Same disease, different patient (if time allows / swap into the start beat)

Say: “Frank is gruff and downplays what happened. Hannah is an anxious stroke patient whose medical story is grounded in a published case report; her name, personality and dialogue are fictional.” Select **Hannah Collins** and show her case card provenance, **PMC-Patients (Zhao et al., Scientific Data 2023), PMID 24707268**. This shows two different role-play experiences around stroke; the sourced report supports the medical story, not the fictional personality. To return to the full Frank flow, select Frank again.

## 30 seconds: let the judge try it

“Try one question yourself. Ask Frank what worries him most, then ask him to smile or hold both arms out. You can also ask whether Linda may stay for the news.” Hand over the mic, or switch to **Text** and let them type. If using keyboard body-language mode, **S** sits or stands; with Camera selected, posture and eye contact come from the webcam.

## 40 seconds: not just one lucky run

Open `docs/oracle-results.md` and `docs/eval-results.md`. Say: “Across this run, the headline results are **TODO: [number and metric from oracle-results.md]** and **TODO: [number and metric from eval-results.md]**. For each evaluation question, the evaluator cites the published case report it judges against.” Fill both TODOs from those result files before presenting; don’t substitute demo observations or invented metrics.

## Controls to remember

- **K** knock; **E** enter / call the patient in; **P** move to a quiet room; **A** speak with a relative in private; **B** return to the patient; **H** disinfect hands; **S** sit/stand in keyboard body-language mode; **R** open the patient record.
- Invite a relative in or ask one to step out by speaking to them. Sitting and eye contact are demonstrated through the webcam; the keyboard mode offers sit/stand.

## If voice fails

Switch the conversation to **Text** and use the encounter text input; the patient interaction still works. Keep **No camera (keys)** available if webcam tracking fails, and use the recorded backup if the app itself is unavailable.
