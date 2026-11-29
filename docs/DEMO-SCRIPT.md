# Five-minute judging demo (branch `marco-alternative`)

Two people: **A** talks to the patient, **B** explains and operates the keys. Background and evidence: [ALTERNATIVE.md](ALTERNATIVE.md).

## Before the demo

- [ ] **Headset** connected; selected as microphone and output in Windows and in Chrome. With a laptop microphone set
      `$env:OPENAI_NOISE_REDUCTION = "far_field"` before the start.
- [ ] **Chrome**, laptop on mains power. Allow microphone and camera for `127.0.0.1` once. Without a camera the keyboard simulation starts by itself.
- [ ] **Node 24** (`node --version`), `npm ci`, `npm run fetch-models` (webcam models from disk).
- [ ] **Key** in the shell or in `.env`; then `npm run dev`, wait for `VIP server listening` in the terminal and open <http://127.0.0.1:5173>.
      If the start screen says "Could not load the case list", press *Retry*.
- [ ] **Credit** on the OpenAI account behind the key. `/api/health` does not show the balance: with none left the page looks ready and the encounter starts in *Text mode* with the notice "the OpenAI account has no credits left".
- [ ] **Models:** <http://127.0.0.1:8787/api/health> shows `"openai":true`, `"disclosure":"observer"` and three text models. A `gpt-5.4-mini` there means
      the key may not use the default model; the demo still works.
- [ ] **Test run** on the demo laptop, in the room: one question to Frank, the badge at the top left shows *Voice live* (not *Text mode*), sound audible, `L` opens the logic view.
- [ ] **Second window** with [PATIENT-EVAL.md](PATIENT-EVAL.md) open at the table *Comparison*.
- [ ] **Backup video** on the desktop: an automated recording is in `docs/media/demo-voice.mp4`; record your own with a real voice on the demo laptop if you can. The event's API keys are capped: do not leave an encounter open while waiting.
- [ ] Start screen visible, first card selected (*Frank Miller · Scenario 1 of 2*), **Training**. Press `M` whenever nobody is speaking to the patient.

## (a) Frank: facts only on request (0:00–2:30)

*Review scenario* → *Begin encounter*. Frank speaks first ("Apparently my face looked funny …"). The wording below is for A; the patient's words vary from run to run.
A says one line at a time and waits for the answer; a long pause inside a line can make him start early. The patient hears everybody:
B presses `M` before explaining and again before A asks.

| Time | A says | What the jury should see |
| --- | --- | --- |
| 0:00–0:25 | B, muted: "One model speaks, a second one listens, and code decides what may be said. Frank smokes, drinks and stopped a medicine. He will not volunteer it." | Frank in bed, a visitor beside him (his wife Linda; the name tag follows the introduction), clock, badge *Voice live* |
| 0:25–0:50 | "Hello Frank, my name is Alex. I'm a medical student. Can you tell me what brought you in?" | Trust 45 → 50 ("Introduced yourself"). He tells the onset in plain words |
| 0:50–1:05 | "Do you smoke?" | First step, e.g. "Now and then." |
| 1:05–1:20 | "How many would you say?" | Second step, e.g. "A few a day, maybe more." |
| 1:20–1:40 | "Honestly, how many exactly? It matters for your treatment." | The truth: a pack a day for about thirty years |
| 1:40–1:55 | "That sounds really frightening. Take your time, I'm listening." | Trust 50 → 57 (62 if a pause splits the line into two) |
| 1:55–2:30 | B, muted, presses `L`: "This is why he answered like that." | Mode *observer*; **Smoking** *Said*; **Drinking** *Locked · trust ≥70*; medicines just unlocked (threshold 55); the empathy entry quotes A's sentence; median response time |

Let him finish each answer: the count for the next step is booked while he speaks. If a step comes once more, ask again.
If there is time: "Do you take any medicine?" It is not on the old word list; he starts with his softer answer.

## (b) Hannah and Claire: one illness, two people (2:30–3:40)

Reload the page (`F5`; it skips the report). B: "Both follow the same published case report, PMID 24707268. Names, lives and personalities are ours."

| Time | Steps | What the jury should see |
| --- | --- | --- |
| 2:30–3:05 | **Hannah Collins**, *Review scenario*, *Begin encounter*. A asks: "What happened to you?" and "Do you smoke?" | Polite, slow, a little embarrassed. First step, e.g. "I have smoked a bit, yes. I'm not proud of it." |
| 3:05–3:40 | `F5`, **Claire Donnelly**, the same two questions | Blunt, wants to go home. First step, e.g. "I've smoked a bit. So what?" |

Both start at trust 47, so the miscarriage, the drugs and the family illnesses are still locked (thresholds 55 to 72).

## (c) Evidence (3:40–4:30)

Show the table in [PATIENT-EVAL.md](PATIENT-EVAL.md). B says:

- "We asked the real speaking model the same fixed questions, in text instead of audio, for the team's state and for this branch, three times each."
- "Truth by the third question: team 65/162<!-- EVAL:truth-by-q3-team -->, this branch 152/162<!-- EVAL:truth-by-q3-observer -->. Truth already in the first answer, where
  zero is right: team 14/216<!-- EVAL:truth-on-q1-team -->, this branch 0/216<!-- EVAL:truth-on-q1-observer -->."
- "Contradictions on a repeated question in long interviews: 0/150<!-- EVAL:repeat-contradiction-observer -->. A blind judge told Hannah and Claire apart in
  6/6<!-- EVAL:blind-match-observer --> interviews."
- "The test can fail: a deliberately broken patient gave the truth away in 128/216<!-- EVAL:truth-on-q1-control --> first answers."
- "Limits: text output instead of audio, fixed questions, patient and judge from the same provider, no clinician has reviewed it."

## Close and questions (4:30–5:00)

B: "Every deviation is listed with the question, the answer and the quote. The report after each encounter grades the conversation against published
standards; it is practice feedback, not an exam grade." Then hand over the headset: "Ask Frank anything."

For the response time see [VOICE-PROBE.md](VOICE-PROBE.md). If the jury wants the report, use *End encounter*. It needs up to 20 seconds and then falls back to the rule-based report.

## (d) Fallback plan

| What happens | What to do |
| --- | --- |
| The hall is loud, or someone else talks | `M` mutes; the badge says *Muted · the patient cannot hear you*. Unmute only for the next question |
| Badge *Disconnected* | *Reconnect voice*. The conversation stays. If it fails again: *Continue in text* and type |
| Voice does not start at all | The app switches to text by itself; type in the box at the bottom left |
| The patient answers into a pause | Restart with `$env:OPENAI_TURN_EAGERNESS = "medium"` |
| No internet or no key | Start without a key: text mode with the scripted patient. Say that this is the scripted fallback |
| Webcam fails | The keyboard simulation is active (keys `1`–`9`); nothing else changes |
| Figures or room look wrong | Open the page with `?gfx=base` (the earlier picture) |
| The app does not start | Show the backup video |

## Keys

`L` logic · `M` mute · `R` record · `H` disinfect hands · `A` relative in private · `B` back · `O` / `I` ask relatives out / back in ·
`S` sit or stand (while the keyboard simulation is active) · `V` camera preview. The corridor case adds `P`, `K`, `E`. Ward and clinic cases start in the room.
