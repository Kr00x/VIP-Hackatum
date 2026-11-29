# Data and evidence

VIP separates clinical story facts from fictional role-play details and from communication teaching references. Dataset presence in this document does not imply that a particular case has already been generated from it. Check each case card's `source` provenance.

## What is real, synthetic and fictional

### Case-story evidence

- [PMC-Patients](https://huggingface.co/datasets/zhengyun21/PMC-Patients) (Zhao et al., “A large-scale dataset of patient summaries for retrieval-based clinical decision support systems,” *Scientific Data*, 2023) contains patient summaries extracted from published, de-identified PubMed Central case reports. The Hugging Face dataset is `zhengyun21/PMC-Patients`; its `PMC-Patients.csv` file is about 545 MB and contains about 167k patients. Licence: **CC BY-NC-SA 4.0**. These are published case reports, not hospital discharge letters.
- **Team-authored case content:** a case marked `source.kind: "authored"` has no external case-report provenance. Patient identity, personality, dialogue and other invented scenario details are fictional. Case-level provenance must distinguish those elements from medical facts.

### Conversation realism references

These sources inform realistic student questions in evaluation; they are not clinical ground truth for a patient's diagnosis or facts.

- [MTS-Dialog](https://github.com/abachaa/MTS-Dialog), Ben Abacha et al., EACL 2023: about 1.7k doctor–patient conversations. Licence: **CC BY 4.0**. **Planned use:** derive or adapt question phrasing for evaluation, with source attribution where recorded.
- [PriMock57](https://github.com/babylonhealth/primock57), Korfiatis et al., 2022: 57 mock primary-care consultations with clinicians and role-playing patients, including transcripts, notes and consultation checklists. Licence: **CC BY 4.0**. **Planned use:** inform realistic student-question templates for evaluation, not patient facts.

### Teaching standards

The rubric is informed by the references listed in [STANDARDS.md](STANDARDS.md). They guide communication teaching and rubric design; they do not provide case ground truth. We cite and paraphrase rather than copy their wording.

## What we do not use

- **Real German Arztbriefe:** no open dataset of real German doctors' letters exists because of privacy. The GraSCCo v1 deposit contains synthetic German clinical letters and states **CC0 1.0 Universal**. Its deposit warns that medical plausibility must not be assumed. [Zenodo record 6539131](https://zenodo.org/records/6539131)
- **MIMIC-IV-Note:** it requires credentialing and a data-use agreement. PhysioNet's 2025 policy forbids sending it to third-party LLM APIs without verified zero retention. VIP does not use it.

## Licence and deployment caveats

PMC-Patients' **CC BY-NC-SA 4.0** licence is non-commercial and share-alike. That may be suitable for a non-commercial hackathon prototype, subject to the licence terms; a commercial product needs a licence review. Keep source attribution and applicable share-alike obligations with any derived material. Licences for the teaching references are not inferred here beyond the facts stated above.

For a hospital deployment, the planned path is to connect the hospital's own letters through Avelios OS and run an on-prem model on a local GPU, subject to the hospital's governance, access controls and data agreements. The team runs a DGX Spark for image generation today; this does not establish that the patient model currently runs locally.

## From dataset to cases

The jury-facing [datasets folder](../datasets/README.md) contains the report sample, bundled cases, and QA oracle as JSONL, plus a self-contained offline viewer and regeneration instructions.

The original PMC-Patients release has about 167k patient summaries from de-identified published case reports. Our current demo filter selects adult stroke and TIA reports. The generator processes one selected report per patient case, checks the case against the app's schema, and records the PMID for display on the case card. The same step can run on demand in batches. The app ships a few examples, and we review generated cases against their sources before adding them.

GraSCCo exercises the same one-letter-to-one-case workflow on synthetic German input. The generated English case records the letter's filename and dataset attribution. Medical plausibility must be assessed separately from schema validation. [Dataset commands](../scripts/data/README.md)

## Provenance and evaluation pipeline

1. **Source report → case JSON.** A selected published case report supplies supported clinical facts. The generated case JSON records source dataset, article identifier/title/URL and licence in `source`; authored role-play details remain explicitly fictional.
2. **Case JSON → QA oracle items.** Each oracle item contains a natural-language question, expected fact IDs, facts that must remain hidden at the tested trust level, and an evidence span from the source report when available. Question phrasing may be informed by MTS-Dialog or PriMock57; those conversations do not establish clinical answers.
3. **Oracle → patient-model evaluation.** Ask the patient model the question at the specified trust level and compare its answer with expected and withheld facts. Record answer, revealed fact IDs, correctness, leaked or invented claims and latency, as represented by `OracleResult`.
4. **Evaluation → numbers.** **Built:** shared contracts define `CaseSource`, `OracleItem` and `OracleResult`; the repository has a repeatable oracle run and a patient evaluation with the speaking model. The numbers stay in the documents that the scripts write:

   - Cases with a published source report: three of six carry a PMID ([CASES.md](CASES.md)); the other three are team-authored
   - Oracle items evaluated, right-level disclosure, guarded leaks, unsupported claims, median and p90 text latency: [oracle-results.md](oracle-results.md), measured on the team state
   - Disclosure by differently worded questions, early disclosure, locked facts, invented details, contradictions in long interviews, personality: [PATIENT-EVAL.md](PATIENT-EVAL.md)
   - Voice latency: shown per encounter in the report; reference runs are in [VOICE-PROBE.md](VOICE-PROBE.md)

These metrics describe this evaluation set and run only; they do not establish clinical safety or general performance.
