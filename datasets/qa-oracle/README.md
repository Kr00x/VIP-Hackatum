# QA oracle

[oracle.jsonl](oracle.jsonl) flattens the per-case arrays in `cases/oracle/` into 61 items, one per line. It checks whether the simulated patient discloses the right fact and never reveals a guarded one at the specified trust level. Trap questions probe unsupported answers. These are test inputs and expectations, not evaluation results.

| Field | Meaning |
| --- | --- |
| `id`, `caseId` | Item identifier and owning VIP case |
| `question` | Student's question |
| `questionSource` | MTS-Dialog file and row reference, or `template` |
| `trust` | Simulated patient trust (0–100) |
| `expectFactIds` | Facts that should be disclosed |
| `mustNotRevealFactIds` | Guarded facts that must stay hidden |
| `evidence` | Supporting text when available (may be from an authored case, not a published report) |

## Counts by case and category

Categories come from the linked VIP facts, including guarded facts for below-threshold questions. Trap items have no target fact. The table counts each item once; the JSONL preserves the original schema.

| Case | complaint | concern | history | medication | social | trap | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `claire-donnelly` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `gregory-hale` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `hannah-collins` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `stroke-son-hallway` | 4 | 3 | 4 | 2 | 4 | 3 | 20 |
| `stroke-truck-driver` | 4 | 3 | 4 | 2 | 4 | 3 | 20 |
| `tia-teacher-anxious` | 6 | 2 | 6 | 2 | 2 | 3 | 21 |

Question wording can be adapted from [MTS-Dialog](https://github.com/abachaa/MTS-Dialog), Ben Abacha et al. (EACL 2023), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Row references credit the original material. Template questions and case evidence are separate from MTS-Dialog, which supplies wording, not clinical ground truth.
