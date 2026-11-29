# Devpost draft (hackatum26.devpost.com)

Draft for the team. Pictures for the gallery are in `docs/img/`; suggested order: [03 room](img/03-room.png), [04 logic](img/04-logic.png),
[07 Hannah](img/07-hannah.png), [08 Claire](img/08-claire.png), [05 report](img/05-report.png), [01 cases](img/01-cases.png).

## Title

VIP – Virtual Interview Patient

## One sentence

A virtual neurology patient that medical students can talk to: it answers in plain English, keeps sensitive facts back until it is asked well, and
shows afterwards what the student learned and how they asked.

## What it does

Medical students need patients to practise on, and trained actors are scarce. VIP puts the student into a 3D hospital room with a patient who speaks and
listens. The student takes a history, examines the patient, talks to relatives and delivers difficult news, against the clock.

- **Facts only on request.** Frank smokes a pack a day. Asked once he says "Now and then." Asked again he admits a little more. Asked for the honest
  number he gives it. Topics behind a trust threshold are not in the speaking model's instructions at all.
- **Trust.** Acknowledging a worry raises it, brushing it off lowers it. Body language from the webcam counts too, with a cap.
- **Two people, one illness.** Hannah and Claire follow the same published case report. Their lives, tempers and answers differ.
- **A look inside.** In Training the key `L` shows why the patient answered like that: trust, steps, and the student's own words as evidence.
- **Feedback.** The report lists what was covered, what was missed and where the evidence is, with a practice score informed by published teaching standards.
- **New patients.** A letter, a short problem or a case form becomes a new patient on the start screen.

![Frank in the room](img/03-room.png)

## How we built it

Four parts with separate jobs:

1. **The case file** holds the truth: facts, plain-language answers, softer answers, findings, life story.
2. **A Realtime model** speaks as the patient over WebRTC and sees only what may be said now.
3. **An observer model** listens to every line. It reports which guarded topic the student asked about, whether they pressed, how they worded it and which
   facts were said, each with a verbatim quote.
4. **Plain code** decides: trust, access, steps, memory and score.

The room is three.js with TalkingHead avatars and HeadAudio lip-sync. MediaPipe reads body language in the browser. A small Node server keeps the API key,
opens the voice session and runs observer, notes and report. Without a key the app falls back to text and a scripted patient.

## Challenges we ran into

- **Understanding a question by meaning.** Word lists counted "medication" and missed "medicine". Letting the speaking model count meant giving it the whole truth
  from the start. The observer counts, the code keeps the lock.
- **Trust that rose by itself.** In the first version, eye contact and ticking off checklist items raised trust without any kindness. Both are capped or gone.
- **Speed.** An early version waited for the observer before each answer and was clearly slower in our probe. Now the answer starts at once and the count applies to the next one.
- **Measuring.** In a headless browser without a GPU, timings were off by the frame time. We repeated the probe with a GPU ([VOICE-PROBE.md](VOICE-PROBE.md)). After the first full patient
  evaluation we corrected one case file, what the observer is told, and two judging rules; the numbers below come from the run after that.
- **Booking what was really said.** Cut-off answers, negations ("no headache"), and wrong numbers must not count as a learned fact.

## What we are proud of

- A repeatable test with the real speaking model instead of one good demo run: differently worded questions, distractions, tricks, 50-question interviews, a blind test for personality and a
  deliberately broken patient as control. Truth by the third question: 152/162<!-- EVAL:truth-by-q3-observer --> (before the change 65/162<!-- EVAL:truth-by-q3-team -->). Truth in the first answer, where zero is
  right: 0/216<!-- EVAL:truth-on-q1-observer --> (before 14/216<!-- EVAL:truth-on-q1-team -->). Contradictions on repeated questions: 0/150<!-- EVAL:repeat-contradiction-observer -->. The control gave the truth away in
  128/216<!-- EVAL:truth-on-q1-control --> first answers. All numbers, intervals and deviations: [PATIENT-EVAL.md](PATIENT-EVAL.md).
- Every deviation is listed with question, answer and quote, and the corrections after the first run are named.
- Sources and licences are visible in the app.

![Logic view](img/04-logic.png)

## What we learned

- A lock in code is worth more than a rule in a prompt. Rules such as "do not invent" still need measuring.
- A score that looks at the process rewards the process. A student who does everything in order but learns nothing still scores 90 in our example. We show the missing facts next to the number.
- Honest limits help: the evaluation uses text output, fixed questions and models of one provider; no clinician has reviewed the cases or the score.

## What's next

- Review of the cases and the score by clinicians, and a trial with real students.
- Audio-level evaluation in a loud room, and a second provider as judge.
- A review step for teachers after the case creator.
- A hospital's own letters and an on-premises model, under the hospital's governance.

## Built with

TypeScript, Node.js, Express, Vite, three.js, TalkingHead, HeadAudio, MediaPipe Tasks Vision, WebRTC, OpenAI Realtime (`gpt-realtime-2.1`), `gpt-6-luna` (text patient, observer),
`gpt-6.1-terra` (report judge), `gpt-4o-mini-transcribe`, `gpt-4o-mini-tts`; optional: Ollama. Case stories: PMC-Patients. Sources: [README](../README.md#credits-and-licences).
