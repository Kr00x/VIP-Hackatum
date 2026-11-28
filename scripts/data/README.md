# Dataset case generators

Run these commands from the repository root. Each successful run turns one report or letter per case into a case JSON that passes the app's validator and carries source provenance. The generator also tags source passages with the fact IDs they support. Before the main session commits generated cases from `cases/`, review them for clinical fidelity and retain their attribution and licence. Git ignores the raw downloads and filtered data under `data/raw/`.

## PMC-Patients

On a machine with room for the roughly 545 MB CSV, download `PMC-Patients.csv` from the [PMC-Patients dataset](https://huggingface.co/datasets/zhengyun21/PMC-Patients) into `data/raw/pmc-patients/`. Stream-filter it to `data/raw/pmc-patients/neuro-stroke.jsonl` with this command.

```sh
npx tsx scripts/data/pmc-filter.ts
```

Generate one case by PMID or draw a seeded sample from the filtered file.

```sh
npx tsx scripts/data/make-pmc-case.ts --random --seed 42
```

Use `--pmid` followed by an actual PMID to select a specific report.

Generate N cases with distinct PMIDs and rotating personalities. The batch reports individual failures, attempts the remaining reports, and returns a nonzero status if any report failed. Successful cases stay in `cases/`.

```sh
npx tsx scripts/data/make-pmc-cases.ts --count 5 --seed 42
```

Use `--query "words"` to require all search words in the title or report text, `--setting bed|desk` to set the encounter location, or `--personality "description"` to use a single personality. Both PMC generators preserve existing case files. PMC-Patients contains de-identified published case-report summaries and is licensed under CC BY-NC-SA 4.0, which requires non-commercial use and share-alike.

## GraSCCo

Download and list the synthetic German clinical letters. You can also save individual `.txt` letters to `data/raw/grascco/`. [Zenodo record 6539131](https://zenodo.org/records/6539131)

```sh
npx tsx scripts/data/grascco.ts --download
npx tsx scripts/data/make-grascco-case.ts --random --seed 42
```

Use `--file "name.txt"` to choose a listed letter. The random option samples letters within the app's input length limit. The English case records the filename and the deposit's CC0 1.0 Universal dedication. GraSCCo is synthetic and its medical plausibility is unverified. If there are no local letters, the generator prints the download command and exits successfully.

All three generators use the text backend configured in `.env`. Set `TEXT_BASE_URL` and `TEXT_MODEL` for a local endpoint, plus `TEXT_API_KEY` if that endpoint requires a key. With only `OPENAI_API_KEY`, generation uses the hosted OpenAI text model.
