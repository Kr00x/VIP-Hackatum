# VIP — four-minute pitch (two presenters)

**Presenter 1 — 0:00–0:15 | Hook**

“Actors are the bottleneck. A medical student may be ready to practise at 11 pm, when no actor is available. VIP gives them a virtual neurology patient they can practise with on demand.”

**Presenter 2 — 0:15–2:15 | Live demo**

“Watch the encounter, and watch what the patient chooses to share.”

1. Select **Sudden Arm and Face Weakness on the Ward**, review the scenario and begin the encounter at the bedside. The scenario describes the person beside the patient as a visitor.
2. The patient opens with “Apparently my face looked funny. I said it always has.” Introduce yourself and ask who the patient and visitor are. Their name tags appear as they are identified.
3. Ask about a sensitive topic without enough trust: the patient gives a cue, not the hidden fact.
4. Follow up with empathy. If trust reaches the disclosure threshold, the patient can reveal that he stopped taking his blood thinner.
5. Interrupt the patient mid-sentence; the interaction records the interruption.
6. Ask the avatar to smile and raise both arms: the FAST-style checks expose the case's specified findings.
7. Once the visitor has been introduced as Linda, the patient’s wife, ask the patient whether she may stay. Deliver the bad news once you’ve respected his choice. He reacts.
8. Acknowledge what driving means to him and ask what worries him most.
9. End on the report and show a feedback item alongside its cited teaching standard.

If using **Approached in the Corridor**, a man stops the student in the corridor. Ask who he is, acknowledge his worry, and offer to let the patient know he is here. Keep medical details private and ask the patient alone whether the visitor may join or receive an update.

**Presenter 1 — 2:15–3:15 | Not just talk**

“The ward case you just saw is fictional and team-authored. The scenario page cites the source when a medical story comes from a published, de-identified case report. The character details remain fictional. The rubric is informed by the cited teaching standards. We also have a QA-oracle format: ask a question, specify which facts should be revealed and which must stay hidden, and compare the model answer with an evidence span. Show the evaluation table here: cases **TODO**, oracle items **TODO**, expected-fact accuracy **TODO**, hidden-fact leakage **TODO**, invented claims **TODO**. We’ll compare local and cloud model results on the same oracle set; measurements are **TODO**.”

**Presenter 2 — 3:15–3:30 | What's next**

“Next, a hospital could connect its own letters through Avelios OS and run an on-prem model on a local GPU, with hospital governance in place. We also plan a teacher case creator. Our DGX Spark is used for image generation today; it is not evidence that the patient model already runs locally.”

## Claims we can make / claims we must not make

| We can say | We must not say |
| --- | --- |
| The rubric is informed by the cited teaching standards. | The rubric is validated against, certified by or compliant with those standards. |
| PMC-Patients contains summaries from published, de-identified PMC case reports. | These are real hospital discharge letters or real German Arztbriefe. |
| Oracle evaluation can count expected facts, leakage, unsupported claims and latency for a defined run. | The patient is clinically safe, always correct or proven reliable based on a demo or unreported numbers. |
| A local-vs-cloud comparison is planned and can be reported with measurements. | The patient model already runs on the DGX Spark or has an established latency/cost advantage. |
| The demo can use fictional characters and cases with explicit provenance. | A fictional personality or dialogue is sourced clinical evidence. |

## Likely judge questions

1. **Where does the patient data come from?** The case-generation plan uses PMC-Patients, summaries extracted from published, de-identified PubMed Central case reports, with source provenance recorded. It is not a hospital-letter dataset. Team-authored cases must be marked as authored. We do not use MIMIC-IV-Note.
2. **How do you know the patient model behaves correctly?** A demo alone cannot show that. We define oracle questions with expected and withheld facts plus evidence spans, then measure correct disclosure, leakage and unsupported claims. Results for this run: **TODO numbers**. This is evaluation of a defined set, not clinical validation.
3. **What is the latency?** We will run the same questions against local and cloud configurations and report median and p95 latency, model/configuration and sample size. Current measurements: **TODO numbers**.
4. **What does it cost?** Cost depends on model, hosting and usage. We have not established a measured cost per session. Report local hardware and cloud usage with a reproducible workload: **TODO numbers**.
5. **How do you protect privacy?** The public case source is de-identified; the prototype does not use real hospital letters. A hospital integration would require its governance and access controls, with an on-prem model planned. Do not send MIMIC-IV-Note to a third-party API under the stated policy unless verified zero retention is established; VIP does not use MIMIC.
6. **What is not built yet?** Hospital-letter integration through Avelios OS, a teacher case creator, and a complete repeatable oracle-results table are planned. The DGX Spark currently supports image generation, not a demonstrated local patient model.
