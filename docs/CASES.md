# Case gallery and provenance

Six validated cases, five patients: Frank Miller appears in two scenarios. Hannah Collins and Claire Donnelly share one published case report and the same ten clinical facts. Their personality, life story and every spoken answer differ.

Cases with a PMID follow a published, de-identified case report (PMC-Patients). Names, jobs, life stories, personalities and dialogue are fictional. Team-written cases are fictional and await clinician review.

| Case | Patient | Age | Occupation | Diagnosis (hidden from the student) | Personality | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `stroke-truck-driver` (bed) | Frank Miller | 62 / M | Long-haul truck driver | Minor right-hemisphere ischaemic stroke | Dry humour, downplays symptoms, and prides himself on being dependable at work. | Written by the team, fictional |
| `stroke-son-hallway` (bed) | Frank Miller | 62 / M | Long-haul truck driver | Minor right-hemisphere ischaemic stroke | Dry humour, downplays symptoms, and prides himself on being dependable at work. | Written by the team, fictional |
| `tia-teacher-anxious` (desk) | Margaret Hughes | 58 / F | Primary-school teacher | Transient ischaemic attack (TIA) | Anxious and chatty. She over-explains small details and asks questions while trying to make sense of what happened. | Written by the team, fictional |
| `hannah-collins` (bed) | Hannah Collins | 39 / F | Library assistant | Bilateral internal carotid artery occlusions with acute right hemispheric infarction and old left hemispheric infarcts | Calm and cooperative, but a bit embarrassed about being confused and needing repeated questions. | [PMID 24707268](https://pubmed.ncbi.nlm.nih.gov/24707268/) (CC BY-NC-SA 4.0) |
| `claire-donnelly` (bed) | Claire Donnelly | 39 / F | Restaurant sous-chef | Bilateral internal carotid artery occlusions with acute right hemispheric infarction and old left hemispheric infarcts | Irritable, impatient, and eager to go home, but able to answer if kept focused. | [PMID 24707268](https://pubmed.ncbi.nlm.nih.gov/24707268/) (CC BY-NC-SA 4.0) |
| `gregory-hale` (bed) | Gregory Hale | 56 / M | Barber | Acute ischemic stroke with thrombocytopenia and later confirmed thrombotic thrombocytopenic purpura due to severe ADAMTS13 deficiency | Chatty and worried, keeps bringing the conversation back to his family and whether this could happen to them too. | [PMID 30766737](https://pubmed.ncbi.nlm.nih.gov/30766737/) (CC BY-NC-SA 4.0) |

## What each patient holds back

“Trust 55” means the fact is locked until the trust score reaches 55. “Played down twice” means two softer replies come before the full answer. All other facts are given on the first fitting question.

| Case | Starting trust | Facts (critical) | Held back |
| --- | --- | --- | --- |
| `stroke-truck-driver` | 45 | 10 (6) | stopped his blood thinner (trust 55, played down twice); how much he smokes (played down twice); how much he drinks (trust 70, played down twice); his father died of a stroke (trust 45) |
| `stroke-son-hallway` | 45 | 10 (6) | stopped his blood thinner (trust 55, played down twice); how much he smokes (played down twice); how much he drinks (trust 70, played down twice); his father died of a stroke (trust 45) |
| `tia-teacher-anxious` | 45 | 10 (7) | how long the episode lasted (played down twice); misses blood pressure tablets (trust 55, played down twice); fears dementia like her mother (trust 50, played down twice) |
| `hannah-collins` | 47 | 10 (3) | miscarriage (trust 55); past injected methamphetamine (trust 60, played down twice); how much she smokes (played down twice); father has lupus (trust 65); brother had TTP (trust 70) |
| `claire-donnelly` | 47 | 10 (3) | miscarriage (trust 58); past injected methamphetamine (trust 62, played down twice); how much she smokes (played down twice); father has lupus (trust 66); brother had TTP (trust 72) |
| `gregory-hale` | 48 | 10 (4) | what is still difficult with his left arm (played down twice); how much he smokes (played down twice); stroke and diabetes in the family (trust 40); falling platelets, transfusion did not help (trust 65); fear that the symptoms get worse or come back (trust 70) |

## Notes on the published cases

- **Pack-years:** the reports give 18 and 40 pack-years. The patients say what that works out at (“about a pack a day for 18 years”). The reports do not say whether the patient still smokes, so the patients leave it open.
- **Hannah and Claire:** the report describes a left homonymous hemianopsia and does not report a gaze palsy. The avatar cannot show a visual field loss, so `follow_finger` has no visible deficit and the finding names the visual fields separately.
- **Gregory:** the scene takes place on the ward after the transfer. ADAMTS13 results, recovery under plasma exchange, the advice at discharge and the two-year follow-up come later in the report. They are not in his facts, record or bad news. The full report passages remain in `sourceChunks` as provenance.
- **Gregory, side:** the report describes left-sided weakness at onset and, later, recovery of the “right extremities”. The case follows the onset and transfer findings (left side).

Life stories (`patient.lifeStory`) hold everyday details only: date of birth, home, family, job, family doctor, hobby and who is waiting. The patient shares them freely when asked.

This page is kept by hand. `npx tsx scripts/list-cases.ts` overwrites it with a shorter table.
