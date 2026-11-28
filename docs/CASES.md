# Case gallery and provenance

Each case is a validated patient in the app's own schema. Cases marked PMID were generated from a published, de-identified case report (PMC-Patients, CC BY-NC-SA 4.0); names, personality and dialogue are fictional, the medical facts follow the report. Team-authored cases are fictional and await clinician review.

| ID | Patient | Setting | Diagnosis | Personality | Source | #Facts | #Critical facts | #Source chunks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hannah-collins | Hannah Collins, — / F | bed | Bilateral internal carotid artery occlusions with acute right hemispheric infarction and old left hemispheric infarcts | Calm and cooperative, but a bit embarrassed about being confused and needing repeated questions. | PMID 24707268 | 10 | 3 | 21 |
| stroke-son-hallway | Frank Miller, — / M | bed | Minor right-hemisphere ischaemic stroke | Dry humour, downplays symptoms, and prides himself on being dependable at work. | team | 10 | 6 | 0 |
| stroke-truck-driver | Frank Miller, — / M | bed | Minor right-hemisphere ischaemic stroke | Dry humour, downplays symptoms, and prides himself on being dependable at work. | team | 10 | 6 | 0 |
| tia-teacher-anxious | Margaret Hughes, — / F | desk | Transient ischaemic attack (TIA) | Anxious and chatty. She over-explains small details and asks questions while trying to make sense of what happened. | team | 10 | 7 | 0 |

- **hannah-collins** — Story from: [PMID 24707268](https://pubmed.ncbi.nlm.nih.gov/24707268/)
- **stroke-son-hallway** — Story from: team-authored, to be reviewed by a clinician
- **stroke-truck-driver** — Story from: team-authored, to be reviewed by a clinician
- **tia-teacher-anxious** — Story from: team-authored, to be reviewed by a clinician

Regenerate with: `npx tsx scripts/list-cases.ts`
