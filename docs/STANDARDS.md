# VIP scoring standards

Doctor’s letters give us what must be found (content ground truth). Communication standards give us how it must be done. The case author marks critical history facts and links objectives to rubric items. The report keeps the source, weight and supporting evidence with each result so faculty can trace the score.

## Calgary-Cambridge and introductions

Transcript checks look for a greeting, a name and clinical role, an open first clinical question, ideas, concerns and expectations, a summary, a check of understanding and an invitation for final questions. Logged actions and speech also provide evidence for welcoming the patient and addressing a present relative. The LLM judge assesses whether the student explained the exam, used plain language and involved the relative appropriately. The introduction also draws on #hellomynameis, and the NKLM provides a German curriculum link for the communication and history objectives.

## SPIKES and NURSE

The news-received event anchors checks for setting, perception, invitation, a warning shot, an empathic response and a subsequent plan. NURSE informs the phrases used to recognise a response to emotion, and the simulator checks time before the student next speaks. The two-turn window and four-second pause are simulator scoring rules. [Baile et al., SPIKES](https://pubmed.ncbi.nlm.nih.gov/10964998/)

## WHO hand hygiene and patient identification

The simulator checks for a hand-hygiene action before the first exam event, using the WHO moment before touching the patient. It looks for a transcript check of name or date of birth as evidence of identity confirmation. This is a narrow simulation proxy for a full identification procedure.

## Confidentiality and consent

GMC confidentiality and consent guidance, MBO-Ä § 9 and StGB § 203 ground the privacy objectives. Deterministic checks match case-specific diagnosis and news words against the transcript, then use timestamped phases and patient consent events to determine who was present and what permission was available at the time. Asking for consent earns a distinct process check, and disclosure to an unauthorized relative requires an affirmative answer. Reports flag hallway disclosure, unauthorized disclosure and missing prior consent checks separately so the student can see what happened.

## FAST and NIHSS

The simulator credits distinct exam requests from logged tool calls. Smiling and showing teeth count as one facial check, raising both arms counts as an arm check, and additional available neurological tests count separately. This is a focused bedside exam proxy with a two-check threshold selected for the station. [Harbison et al., FAST](https://pubmed.ncbi.nlm.nih.gov/12511753/)

## AHA/ASA onset time

The transcript detector looks for symptom onset, elapsed time or last known well. The case’s onset fact is evaluated separately because asking the question and uncovering usable timing information are distinct clinical tasks.

## Safety-netting

Following Neighbour’s safety-netting step, a transcript check looks for both a trigger, such as returning or worsening symptoms, and an instruction for obtaining help. The stroke and TIA cases also surface a safety flag when the student ends the encounter without this advice.

## Nonverbal evidence

Work on clinician–patient interaction supports including observable attention and positioning alongside speech. VIP uses timestamped eye contact and posture signals, time spent at the door, chart-reading time and logged interruptions. The sensor signals are proxies for attention and interaction, and the scoring cutoffs are product choices. [Hall, Harrigan and Rosenthal](https://www.sciencedirect.com/science/article/abs/pii/S0962184905800496)

## Weights

| Phase | Available points across all items | Reason for the weight |
| --- | ---: | --- |
| Preparation | 11 | Knocking and hand hygiene are short procedural steps. Setting carries more weight because the news is sensitive. |
| Initiating | 18 | Introductions and an open question shape the encounter. Welcome and hallway redirection depend on how it starts. |
| Gathering | 30 | The most heavily weighted phase rewards finding critical facts, establishing onset and responding to the patient’s priorities and cues. |
| Examination | 10 | A focused neurological exam carries most of the phase’s points. Asking permission and explaining the exam are narrower checks. |
| Explaining | 12 | Plain language, checking understanding and planning each help the patient act on what they hear. |
| Bad news | 25 | The score rewards preparation and sequencing, with the most points for responding to emotion. |
| Relatives | 22 | Unauthorized disclosure and missing consent carry substantial patient safety, autonomy and legal consequences. |
| Closing | 7 | A final invitation and safety-net instructions support action after the encounter. |
| Nonverbal | 20 | Posture, attention and timing distinguish the simulator. Verbal content still decides most of the safety-critical points. |
| All items | 155 | The catalogue includes mutually exclusive entry checks and optional encounter behaviors. |

Critical facts and avoiding unauthorized disclosure each carry 10 points, the highest individual weights. Nonverbal behavior has a design target of roughly one-fifth of the judged score. Its exact share varies by encounter and available evidence, and it accounts for 20 of 155 points (13%) in the full catalogue. We renormalize over applicable, judged items. Procedural steps usually carry two or three points each because they represent brief, discrete behaviors.

## Limits and faculty validation

Phrase matching can miss paraphrases or misread a keyword in context. Tool timestamps depend on the simulated patient’s responses, and gaze estimates depend on camera placement and tracking quality. The LLM judge can also vary on the same evidence, especially when transcripts are incomplete. These weights and thresholds are intended for formative feedback.

Have faculty mentors and practicing neurologists review the cases, check evidence against their station objectives and agree on examples of passes, misses and unjudgeable behavior. Ask two or more OSCE examiners to independently rate varied recorded encounters, including ambiguous speech, privacy edge cases and missing camera evidence. Compare item-level agreement between examiners and with the simulator, then review disagreements and overall score differences before revising the rubric and re-testing on separate recordings.

## References

- **cc** — Kurtz S, Silverman J, Draper J. Teaching and Learning Communication Skills in Medicine. 2nd ed. Radcliffe; 2005 – and Silverman J, Kurtz S, Draper J. Skills for Communicating with Patients. 3rd ed. CRC Press; 2013 (Calgary-Cambridge Guide).
- **hellomynameis** — Granger K. #hellomynameis campaign; 2013.
- **spikes** — Baile WF, Buckman R, Lenzi R, Glober G, Beale EA, Kudelka AP. SPIKES – A six-step protocol for delivering bad news: application to the patient with cancer. The Oncologist. 2000;5(4):302–311.
- **nurse** — Back AL, Arnold RM, Tulsky JA. Mastering Communication with Seriously Ill Patients. Cambridge University Press; 2009 (NURSE statements).
- **who-hh** — World Health Organization. WHO Guidelines on Hand Hygiene in Health Care. Geneva: WHO; 2009 (My 5 Moments for Hand Hygiene).
- **who-psol** — WHO Collaborating Centre for Patient Safety Solutions. Patient Safety Solutions, Solution 2: Patient Identification; 2007.
- **gmc-conf** — General Medical Council. Confidentiality: good practice in handling patient information; 2017.
- **gmc-consent** — General Medical Council. Decision making and consent; 2020.
- **mbo** — Bundesärztekammer. (Muster-)Berufsordnung für die in Deutschland tätigen Ärztinnen und Ärzte (MBO-Ä), § 9 Schweigepflicht.
- **stgb203** — Strafgesetzbuch (StGB) § 203 – Verletzung von Privatgeheimnissen.
- **fast** — Harbison J, Hossain O, Jenkinson D, Davis J, Louw SJ, Ford GA. Diagnostic accuracy of stroke referrals from primary care, emergency room physicians, and ambulance staff using the Face Arm Speech Test. Stroke. 2003;34(1):71–76.
- **nihss** — Brott T, Adams HP Jr, Olinger CP, et al. Measurements of acute cerebral infarction: a clinical examination scale. Stroke. 1989;20(7):864–870.
- **aha-stroke** — Powers WJ, Rabinstein AA, Ackerson T, et al. Guidelines for the Early Management of Patients With Acute Ischemic Stroke: 2019 Update. Stroke. 2019;50(12):e344–e418.
- **neighbour** — Neighbour R. The Inner Consultation. MTP Press; 1987 (safety-netting).
- **hall1995** — Hall JA, Harrigan JA, Rosenthal R. Nonverbal behavior in clinician–patient interaction. Applied and Preventive Psychology. 1995;4(1):21–37.
- **nklm** — Medizinischer Fakultätentag. Nationaler Kompetenzbasierter Lernzielkatalog Medizin (NKLM) 2.0; 2021 – ärztliche Gesprächsführung.

Citations to be double-checked before they go on slides.
