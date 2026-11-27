# VIP – Virtual Interview Patient · Team Brief

Status: 27 Nov 2026, evening. **Topic decision: tomorrow, 28 Nov, 10:00.**
This file collects everything we know and decided so far.

---

## 1. The challenge (Avelios @ HackaTUM 2026)

**Problem:** Medical students must practise history-taking and breaking bad news. Trained simulated-patient actors are the bottleneck: expensive, hard to schedule, few slots. Missing: practice on demand, any time, with no one watching.

**Task:** Build a virtual patient that students can actually talk to.

**Must have**
- A believable medical background story
- English: the patient speaks and understands English
- A distinct personality, with emotion in the voice
- A flowing conversation that reveals facts only when asked
- A working demo: a recording, or live at our table

**Nice to have**
- Structured patient-history extraction from the talk
- Feedback for the student after the talk
- A tool for teachers to create new patients
- An avatar or facial expressions

**Not needed:** login/user management, polished UI, every medical specialty, business plan or pitch slides.

**Judging ("how real the conversation feels")**
- Naturalness: fast responses, patient stays in character
- Medical consistency: no invented or contradictory facts
- Personality: two patients with the same disease feel different
- A demo that works: someone talking to the patient, recorded or live at the table

**Hard parts they named**
1. Latency: every stage adds delay
2. Selective disclosure: patient knows the whole case, reveals facts only when asked, in lay language
3. Consistency: no contradictions, even 15 minutes in
4. Turn-taking: students interrupt, pause, change topic
5. Evaluation: show the patient behaves correctly *beyond one lucky demo run*

**Their advice:** speak like a patient, fix the facts up front, measure latency from the first prototype, watch API costs (keys are capped), plan for a loud room (headset mic, backup video, text fallback), cut scope on day one.

**Resources:** No dialogue dataset is provided. They give an **OpenAI API key with capped usage** (message them on Discord: team name, all members, one contact person). They explicitly welcome own ideas, "including ML engineering such as patient-history extraction". Slide: "Surprise us."

**Prizes:** every member of the top two teams wins (1st: iPad + €50 voucher, 2nd: Garmin band + €50 voucher).

---

## 2. What the mentors told us

- Focus on **one field** (we chose neurology).
- **Nonverbal behaviour is very important.** Standing at the door, not getting down to eye level etc. is "perfect, out of the box".
- The **hospital-bed scenario** is a very good idea.
- Demo is **live on our own laptop**. Lighting is fine, the camera should work; the upper body will definitely be visible.
- **English is important.**
- Assessment rules/rubric: still to be asked (we will ask).

---

## 3. Our concept

**Tagline:** *Real patients don't just listen. They watch.*

**In one sentence:** A virtual neurology patient in a 3D room who reacts to what you say *and* how you behave. Your body language decides how much the patient trusts you, and so how much they tell you.

**Why it stands out:** Most teams will probably build voice only. We add the body: the student's behaviour is tracked by webcam, and the patient also shows body signals the student must read. Voice-only teams cannot do this, and they cannot do a physical exam.

### 3.1 Body language in both directions
- **Patient reads the student** (webcam): distance, posture, eye level, eye contact, facing, arms crossed, staying at the door.
- **Student reads the patient** ("reading people", idea from a family member): the patient shows cues such as hesitating, looking away, speaking quieter, rubbing the left arm. The student must notice and address them ("You hesitated – is something worrying you?"). Picking up verbal and nonverbal cues is a real assessment item (Calgary-Cambridge guide).

### 3.2 Adaptive webcam tracking (MediaPipe, local in the browser)
The scenario card at the start sets the situation. The system switches mode by face size in the image, only after ~2 s of a stable reading.

| | Near: at the desk, upper body | Far: at the bedside, full body |
|---|---|---|
| Focus | Face and head | Body and position |
| Signals | Eye contact (via head direction; true gaze is too noisy on laptop cams), smile/frown, nodding, leaning in, turning away | Distance to bed (shoulder width in pixels), standing vs. crouching/sitting at eye level (head height), facing vs. turned away, arms crossed, staying at the door |
| MediaPipe | Face Landmarker | Pose Landmarker |

Rules: only 4–5 robust signals; no hand gestures (too unreliable on a laptop cam). A false alarm in the demo costs more than a missing signal. Tracking must work **without calibration** (the jury may try it).

### 3.3 Trust mechanic (key feature)
- Good body language and empathy raise trust; bad behaviour lowers it.
- Sensitive facts (alcohol, smoking, fear of the diagnosis) are only revealed when trust is high.
- Demo moment: same question asked from the door vs. seated at the bed → different answer.

### 3.4 Physical symptoms and neurological exam
- Body symptoms via animations: limping, tremor (Parkinson's, bones wobbled in code), facial droop (stroke, via face blendshape).
- **Neuro exam in the room:** the student says "Please smile", "Raise both arms", "Follow my finger" → the avatar performs it with the deficit (drooping mouth corner, one arm drifting down – FAST stroke test). Only possible with a body.
- Test criterion example: did the student notice the limp and ask about it?

### 3.5 Outcomes are not always happy
A good conversation does not guarantee a good outcome. The case file can define that a very difficult patient leaves anyway (e.g. walks out). The patient AI triggers this via function calls.

### 3.6 Two modes
- **Training:** live hints, visible trust meter, optional "inner voice" thought bubble (e.g. "He's still at the door… seems in a hurry. I won't mention the drinking."). Shows the jury *why* the patient hides something.
- **Test:** no hints, no interruptions, full report at the end.

### 3.7 Freeze-frame question (severe news only)
- **Max once per session**, and only in cases with severe news: life-threatening or life-changing (neuro examples: ALS, brain tumour, MS, permanent paralysis after stroke, driving ban after a seizure).
- Flow: student delivers the news → patient AI calls `bad_news_received()` → patient reacts (shock, denial, anger or silence) → scene freezes and blurs → "How do you assess the patient's reaction?" → multiple choice → conversation continues.
- Correct reading and distractors are defined in the case file (no AI-invented answers).
- The report also checks whether the student responded empathically afterwards (the "Emotions" step of the SPIKES protocol).

### 3.8 Patient record panel ("Akte")
- The student can open it **before and during** the conversation.
- Contains: history, relatives with relationship (e.g. supportive wife, estranged son), who may receive information (confidentiality release, power of attorney), notes ("patient does not want daughter to know").
- **Penalty for screen-staring:** if the panel is open and there is no eye contact for too long while the patient is talking, the student loses points (realistic: doctors staring at the screen).
- Cheap to build (~1–2 h), can be done early.

### 3.9 Feedback report (the letter is the oracle)
The doctor's letter / case file is the ground truth. The report shows:
- facts uncovered vs. missed
- cues noticed vs. missed
- timeline of nonverbal behaviour and trust
- freeze-frame answer (if any)
- simple speech metrics (talk-time ratio, interruptions) if time allows

### 3.10 Evaluation = proof, not luck
A bot plays many student conversations against our patient (text mode). Every answer is checked against the fact sheet. Pitch number: "N simulated interviews, X invented facts, Y contradictions". Hits medical consistency and hard part #5. Can run cheaply on the HM GPU.

---

## 4. Scope

**Core (must work)**
- Voice patient (OpenAI Realtime) with one neurology case, selective disclosure, lay language
- 3D room (desk + bed) and talking avatar
- Webcam near/far signals → events into the conversation
- Trust mechanic + patient cues
- Training/test modes + end report
- Text-chat fallback + backup video

**Stretch (in this order)**
1. Neuro exam (FAST) + body symptoms (limp, droop, tremor)
2. Inner voice (training only)
3. Freeze-frame question (severe news cases)
4. Patient record panel with screen-staring penalty
5. Evaluation bot with numbers
6. Second personality for the same disease
7. Relatives in the room: patient alone vs. with family. Criteria: address the patient not the relative, stop the relative answering for the patient, take the relative aside, check the record for who may receive information. Example: patient only admits alcohol when the wife has left. Cheap version: relative with a few fixed lines and their own voice (~4–6 h); a second free-talking AI is >10 h and risky.
8. Live patient chart filling during the talk, replay with markers, heart monitor at the bed reacting to stress, head-coupled 3D camera

**Parked (not now)**
- Routine procedures like blood draw (maybe later)
- Fine-tuning the live patient voice
- Teacher tool, more than one specialty, hand gestures, fancy UI

---

## 5. Architecture and tools

Everything must run **combined in one app** at the end: 3D, student tracking, voice, results.

```
Browser (one page, our laptop)
├─ Three.js + TalkingHead   → 3D room, patient, animations
├─ MediaPipe Tasks Vision   → camera: face (near) / body (far)
├─ OpenAI Realtime (WebRTC) → speech in/out + function calls (limp, leave, mood, cues)
└─ Event bus (JS)           → connects everything, computes trust, logs timeline

Small server (Node or Python)
├─ issues ephemeral Realtime token (API key never in the browser)
├─ loads case file (facts, personality, outcome)
└─ after the talk: transcript → extraction → report
```

**Tools**
- **Three.js + TalkingHead** (MIT): avatar with lip-sync from streaming audio (HeadAudio), moods (`setMood`), eye contact (`lookAt`, `makeEyeContact`), gestures, `avatarOnly` mode to embed in our own scene. Has an **OpenAI Realtime WebRTC demo** – our starting point. Sample avatar `mpfb.glb` is CC0. Note: avatars need a Mixamo-compatible rig + ARKit and Oculus viseme blendshapes. A `lying` pose is mentioned in the docs but not verified; fallback: patient sits upright in bed.
- **Ready Player Me is shut down** (Netflix acquisition, services ended 2026) – old avatar tutorials won't work.
- **Mixamo** (free, Adobe login): animations – injured walk/limp, sit, stand up, walk out.
- **Kenney / Poly Pizza** (CC0): furniture (bed, desk, chairs, door), or simple boxes.
- **Quaternius** (CC0): fallback low-poly characters with animations, but no face.
- **MediaPipe Tasks Vision**: Pose Landmarker + Face Landmarker, ~30 fps in the browser, video never leaves the laptop.
- **OpenAI Realtime API**: speech-to-speech, low latency, emotion, interruptions; function calling drives the body. Nonverbal events are injected into the session as context; the patient can also react without the student speaking (e.g. student silent at the door for 10 s).
- **GPT (text)**: report/extraction. Fallback if the HM GPU is unreachable.
- **HM GPU (120 GB, via eduVPN)**: offline only (evaluation runs, possible fine-tuning). **Not in the live demo path** (venue Wi-Fi + VPN = latency and outage risk).

**Planned function calls (patient AI → app)**
`set_mood(mood)`, `show_cue(cue)`, `limp_to_chair()`, `leave_room()`, `bad_news_received()`, `think(text)` (inner voice), `perform_exam(action)` (smile, raise arms, follow finger).

---

## 6. Cases and data

**Specialty:** neurology (e.g. stroke/TIA, headache/migraine, seizure, MS, Parkinson's).

**Idea:** doctor's letters as ground truth. Each letter becomes a case; the patient behaves like a game NPC that can play many scenarios, and because we know the truth we can grade the student ("oracle"). Business fit: Avelios holds thousands of letters in their hospital OS → letter in, practice patient out, with an answer key.

**Case file sketch**
```
case:
  specialty, setting (desk | bed), scenario_card (shown at start)
  patient: age, personality, speech style, voice
  facts: [{text, lay_phrase, disclose: on_ask | trust >= X | relative_absent}]
  cues: [{fact, trigger_topic, behaviour, correct_reading, distractors[]}]
  symptoms: [limp, tremor, facial_droop_left, arm_drift_right]
  bad_news: {severe: bool, news, reaction: shock | denial | anger | silence}
  record: {history, relatives: [{relation, relationship, authorized, notes}]}
  outcome: e.g. leaves at the end regardless / if trust < X
```

**Public datasets (English)**
| Dataset | What | Size | Licence |
|---|---|---|---|
| `AGBonnet/augmented-clinical-notes` (Hugging Face) | clinical note + doctor–patient conversation + structured summary JSON | ~30k triplets | MIT |
| MTS-Dialog (GitHub `abachaa/MTS-Dialog`) | dialogues written by annotators with a medical background, with notes | 1.7k | CC BY 4.0 |
| ACI-Bench (GitHub `wyim/aci-bench`) | role-played visit dialogues + expert notes | ~200 | CC BY 4.0 |
| MTSamples | sample medical reports, has a neurology category | ~5k | public |

Caveats: augmented-clinical-notes conversations are synthetic (generated with GPT-3.5), not real visits – fine for a hackathon, but we say so. Real German letters would be patient data (GDPR) and in the wrong language.

---

## 7. Fine-tuning decision

- **Not tonight.** It costs too much time; GPT handles extraction for now.
- Doctor's letters are written in doctor language – a model fine-tuned on them would sound like a doctor, not a patient.
- If we have time later: fine-tune a **history extractor** (transcript → structured patient-history JSON) on augmented-clinical-notes with a ~7–8B Qwen instruct model + LoRA (Unsloth or TRL + PEFT). It runs after the talk (latency irrelevant), matches Avelios' "patient-history extraction" idea, and gives us a real metric (field accuracy on a held-out split).
- Optional comparison: patient-reply model on MTS-Dialog vs. prompted GPT on our consistency test – pitch material only.

---

## 8. Plan

**If we pick this topic – overnight build (Claude + Codex)**
- Claude: repo, shared contracts (case file, events, function names, report format), PLAN.md, integration, trust logic, modes, text fallback.
- Codex lanes in parallel: A server (token, case loading, report) · B 3D room + TalkingHead + animations · C MediaPipe near/far signals with debounce · D 1–2 neurology cases + report view.
- Haiku: runs checks.
- Realistic state at 10:00: the app runs end to end in text mode; 3D and camera signals work; voice runs once our key is in.

**What we must do ourselves**
- Put the OpenAI key into `.env` ourselves.
- Download the Mixamo animations (Adobe login, ~5 min).
- Test mic and camera live.
- Choose a real project folder.

**40 h timeline**
| Hours | Goal |
|---|---|
| 0–3 | TalkingHead Realtime demo running with our key; measure latency (biggest risk first) |
| 3–8 | Case fact sheet, patient prompt, selective disclosure; 3D room with desk + bed |
| 8–14 | MediaPipe near/far signals → events; avatar gaze and mood react |
| 14–20 | Trust mechanic, patient cues, training hints, test report |
| 20–28 | Stretch: neuro exam, inner voice, freeze-frame, record panel, eval bot |
| 28–36 | Demo script, backup video, text-chat fallback |
| rest | Buffer and sleep |

**Roles (two people):** A – voice, patient logic, cases, evaluation. B – 3D, avatar, MediaPipe, UI.

---

## 9. Pitch: maximum leverage

1. **Jury feels it in 30 seconds:** ask a question standing, then the same question seated → different answer. Memorable among many teams.
2. **Proof instead of luck:** evaluation numbers (consistency, no invented facts).
3. **Letter in, patient out:** endless practice patients from Avelios' own data, with an answer key; same letter + different personality = "two patients feel different".
4. **Avoid:** anything that interrupts the conversation or makes the demo shaky. Freeze-frame and inner voice stay limited / training-only.

---

## 10. Risks

- Conversation must be as good as voice-only teams (same OpenAI key → similar baseline).
- Realtime API cost cap – test logic in text mode, voice at the end.
- Latency with voice + 3D + tracking on one laptop.
- Space at the table for far mode (2–3 m behind the laptop).
- False nonverbal alarms – only use signals stable for ~2 s.
- Demo crash – backup video + text fallback.
- If we choose another topic at 10:00, overnight work is wasted.

---

## 11. Still to ask the mentors

1. Is the OpenAI key enabled for the **Realtime API**, and how high is the cap?
2. **Who talks to the patient in the demo** – us or the jury? (Jury → must work without calibration and without explanation.)
3. Is neurology a good single field, and which cases do students practise most?
4. Can they provide anonymised doctor's letters, or are public/synthetic ones fine?
5. How do they want to see evaluation (e.g. a consistency score over many automated runs)?
6. Is breaking bad news in scope, or only history-taking?
7. Which nonverbal points are assessed in their rubric / OSCE? (already planned to ask)
8. Is local webcam processing in the browser fine privacy-wise?

---

## 12. Sources

- Avelios challenge slides (HackaTUM 2026)
- TalkingHead: https://github.com/met4citizen/TalkingHead
- HeadAudio: https://github.com/met4citizen/HeadAudio
- Ready Player Me acquisition: https://techcrunch.com/2025/12/19/netflix-acquires-gaming-avatar-maker-ready-player-me/
- augmented-clinical-notes: https://huggingface.co/datasets/AGBonnet/augmented-clinical-notes
- NoteChat paper: https://arxiv.org/abs/2310.15959
- MTS-Dialog: https://github.com/abachaa/MTS-Dialog
- ACI-Bench: https://github.com/wyim/aci-bench
