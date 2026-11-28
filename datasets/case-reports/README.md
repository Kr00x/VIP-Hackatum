# PMC-Patients neuro/stroke sample

[pmc-patients-neuro.jsonl](pmc-patients-neuro.jsonl) contains 152 de-identified patient summaries: 2 used by bundled VIP cases and 150 additional examples sampled from 1500 filtered rows. The additional sample uses a fixed hash order and rotates through sex and age-decade groups; it is for browsing, not a representative clinical sample.

Source: [PMC-Patients](https://huggingface.co/datasets/zhengyun21/PMC-Patients), Zhao et al., “A large-scale dataset of patient summaries for retrieval-based clinical decision support systems,” *Scientific Data* (2023). These are summaries extracted from published, de-identified PubMed Central case reports, not hospital discharge letters or freshly anonymized clinical records. Each row links to the original article record for its title and authors. We preserve the filtered source text, select rows, and rename and add metadata fields; we do not redistribute the original journal articles.

## Filter and format

[pmc-filter.ts](../../scripts/data/pmc-filter.ts) requires a patient UID, numeric PMID, title, all parsed ages to be at least 18, and a summary of 600–6,000 characters. It uses title and text cues for ischemic stroke, TIA or cerebral infarction, with exclusions for likely hemorrhage, mimics and similar terms when not supported by ischemic cues. A general stroke mention or acute/transient presentation with at least two of hemiparesis, aphasia and facial droop can also qualify. This is a keyword heuristic, not a diagnostic label.

Each line gives `patient_uid`, `PMID`, `title`, `age` in years, `sex` (the source gender field), `text`, `url`, `license` and `usedByCase` (case ID or null). If a report backs multiple cases, `alsoUsedByCases` lists the remaining IDs.

## From report to VIP case

The generator extracts supported clinical facts, adds patient-friendly phrasing and gives the fictional character a name, personality and role-play framing. The [VIP case export](../cases/README.md) lists which source passages were tagged to support each case's facts. Schema checks and passage tags are not clinical validation.

PMC-Patients material is shared under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): retain attribution and source links, indicate modifications, use it non-commercially, and share adaptations under the same licence.
