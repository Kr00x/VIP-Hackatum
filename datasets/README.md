# VIP datasets

Download or clone this folder and double-click [index.html](index.html). It contains the data and runs offline with no server. The JSONL files are also readable directly (one record per line). The viewer exposes the case answer keys and is intended for jury inspection, not for students during an assessment.

| Dataset | What | Size | Licence | Source | Used for |
| --- | --- | --- | --- | --- | --- |
| [Case reports](case-reports/README.md) | 152 de-identified summaries | 0.489 MB | CC BY-NC-SA 4.0 | PMC-Patients | Clinical source evidence and browsing |
| [VIP cases](cases/README.md) | 6 fictional simulation cases | 0.071 MB | PMC-derived material: CC BY-NC-SA 4.0; team-authored material noted separately | Bundled case JSON | Patient simulation and provenance |
| [QA oracle](qa-oracle/README.md) | 61 question and disclosure checks | 0.019 MB | MTS-Dialog wording: CC BY 4.0 | Bundled oracle JSON, MTS-Dialog and VIP templates | Test expected disclosure and guarded-fact leakage |
| [Judge bench](judge-bench/README.md) | 72 records | 0.118 MB | See lane notes | See lane notes | Judge evaluation |
| [RAG corpus](rag-corpus/README.md) | 542 records | 0.644 MB | See lane notes | See lane notes | Retrieval grounding |

## Regenerate

With the repo's existing Node dependencies and the local `data/raw/pmc-patients/neuro-stroke.jsonl` available, run from the repository root:

```sh
npx tsx scripts/data/export-datasets.ts
```

If you need the gitignored input, see [the PMC-Patients preparation steps](../scripts/data/README.md#pmc-patients). The export itself is offline, deterministic, and uses no model or API key. It also embeds any `*.jsonl` already present in the Judge bench or RAG corpus folders. File sizes above are decimal MB; the generated HTML is 1.351 MB.
