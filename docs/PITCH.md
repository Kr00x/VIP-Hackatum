# VIP — four-minute pitch (two presenters)

**Presenter 1 — 0:00–0:15 | Hook**

“Actors are the bottleneck. A medical student may be ready to practise at 11 pm, when no actor is available. VIP gives them a virtual neurology patient they can practise with on demand.”

**Presenter 2 — 0:15–2:15 | Live demo**

“Watch the encounter, and watch what the patient chooses to share.”

1. Choose a case and begin. Ward cases start at the bedside.
2. The patient downplays the symptoms: “Apparently my face looked funny. I said it always has.”
3. Ask about a sensitive topic without enough trust: the patient deflects, sometimes with a visible cue, and does not give the hidden fact.
4. Follow up with empathy and build trust. A guarded fact comes in steps: played down, a little more, then the truth, and only that fact.
5. Interrupt the patient mid-sentence; the interaction records the interruption. Press `L` to show why the patient reacts as they do.
6. Ask the avatar to smile and raise both arms: the FAST-style checks expose the case's specified findings.
7. With the wife's presence and the patient's consent addressed, deliver the bad news. The patient reacts.
8. End on the report: show the feedback item and its cited teaching standard.

**Presenter 1 — 2:15–3:15 | Not just talk**

“The case card shows provenance: whether the medical story comes from a published, de-identified case report or is team-authored, while the character details remain fictional. Each report rubric item cites its standard. We also have a QA-oracle format: ask a question, specify which facts should be revealed and which must stay hidden, and compare the model answer with an evidence span. Show the comparison table of [PATIENT-EVAL.md](PATIENT-EVAL.md) here: fixed interviews with the speaking model, counted as n of N with intervals, for the team state and this branch, plus a broken patient as control. Truth by the third question: 152/162<!-- EVAL:truth-by-q3-observer -->; truth in the first answer, where zero is right: 0/216<!-- EVAL:truth-on-q1-observer -->; contradictions on repeated questions: 0/150<!-- EVAL:repeat-contradiction-observer -->. The QA oracle compares a cloud and a local text model on the same questions ([oracle-results.md](oracle-results.md), team state).”

**Presenter 2 — 3:15–3:30 | What's next**

“Next, a hospital could connect its own letters through Avelios OS and run an on-prem model on a local GPU, with hospital governance in place. The case creator on the start screen already turns a letter, a short problem or a form into a patient; reviewing such cases stays with a clinician. Our DGX Spark is used for image generation today; it is not evidence that the patient model already runs locally.”

## Claims we can make / claims we must not make

| We can say | We must not say |
| --- | --- |
| The rubric is informed by the cited teaching standards. | The rubric is validated against, certified by or compliant with those standards. |
| PMC-Patients contains summaries from published, de-identified PMC case reports. | These are real hospital discharge letters or real German Arztbriefe. |
| Oracle evaluation can count expected facts, leakage, unsupported claims and latency for a defined run. | The patient is clinically safe, always correct or proven reliable based on a demo or unreported numbers. |
| A local-vs-cloud comparison of the text patient was measured on the team state (oracle-results.md). | The patient model already runs on the DGX Spark or has an established latency/cost advantage. |
| The demo can use fictional characters and cases with explicit provenance. | A fictional personality or dialogue is sourced clinical evidence. |

## Likely judge questions

1. **Where does the patient data come from?** The case-generation plan uses PMC-Patients, summaries extracted from published, de-identified PubMed Central case reports, with source provenance recorded. It is not a hospital-letter dataset. Team-authored cases must be marked as authored. We do not use MIMIC-IV-Note.
2. **How do you know the patient model behaves correctly?** A demo alone cannot show that. We define oracle questions with expected and withheld facts plus evidence spans, then measure correct disclosure, leakage and unsupported claims. The numbers are in [PATIENT-EVAL.md](PATIENT-EVAL.md) (speaking model, team state and this branch) and [oracle-results.md](oracle-results.md) (text model, team state). This is evaluation of a defined set, not clinical validation.
3. **What is the latency?** In a [voice probe](VOICE-PROBE.md) with one case on one PC, the median from detected end of speech to the patient's voice was 808–948 ms in six runs of this branch and 914 ms in one run of the team state, seven rounds each: no difference beyond the scatter. From the real end of the question, including end-of-speech detection, the medians were 1.5–2.0 s with `near_field` (five runs), 3.0 s for the team and 2.8 s without noise reduction (one run each: a hint, not proof). The report shows median and 95th percentile of each encounter. Text-model latency, cloud and local, is in [oracle-results.md](oracle-results.md).
4. **What does it cost?** Cost depends on model, hosting and usage. We have not established a measured cost per session. Before quoting a price, measure local hardware and cloud usage with a reproducible workload.
5. **How do you protect privacy?** The public case source is de-identified; the prototype does not use real hospital letters. A hospital integration would require its governance and access controls, with an on-prem model planned. Do not send MIMIC-IV-Note to a third-party API under the stated policy unless verified zero retention is established; VIP does not use MIMIC.
6. **What is not built yet?** Hospital-letter integration through Avelios OS, a review step for teachers after the case creator, and a test with real students are not built. The DGX Spark currently supports image generation, not a demonstrated local patient model.
