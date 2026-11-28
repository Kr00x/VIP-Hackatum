# Guideline RAG corpus

Openly licensed secondary reading for VIP's simulated neurology interview judge. Rubric tags point to related material, not to verbatim editions of the standards that informed the rubric. A tag such as `aha-stroke` or `gmc-conf` does not make the linked article an AHA/ASA guideline, a GMC policy, or advice on local law.

## Sources and attribution

### Encyclopaedia (Wikipedia)

Every row in this table is by **Wikipedia contributors**. Each article link leads to its contributor history through **View history**. Passage text is extracted, cleaned, and split into overlapping excerpts; it remains under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Keep the source link, contributor credit, licence link, and modification notice with redistributions, and apply share-alike to adaptations of the source text.

| Article | Licence | Rubric tags |
| --- | --- | --- |
| [SPIKES](https://en.wikipedia.org/wiki/SPIKES) | CC BY-SA 4.0 | `spikes` |
| [Calgary&ndash;Cambridge model](https://en.wikipedia.org/wiki/Calgary%E2%80%93Cambridge_model) | CC BY-SA 4.0 | `cc` |
| [Medical history](https://en.wikipedia.org/wiki/Medical_history) | CC BY-SA 4.0 | `cc` |
| [Doctor&ndash;patient relationship](https://en.wikipedia.org/wiki/Doctor%E2%80%93patient_relationship) | CC BY-SA 4.0 | `cc`, `gmc-consent` |
| [Physician&ndash;patient privilege](https://en.wikipedia.org/wiki/Physician%E2%80%93patient_privilege) | CC BY-SA 4.0 | `gmc-conf` |
| [Informed consent](https://en.wikipedia.org/wiki/Informed_consent) | CC BY-SA 4.0 | `gmc-consent` |
| [Shared decision-making in medicine](https://en.wikipedia.org/wiki/Shared_decision-making_in_medicine) | CC BY-SA 4.0 | `cc`, `gmc-consent` |
| [Teach-back method](https://en.wikipedia.org/wiki/Teach-back_method) | CC BY-SA 4.0 | `cc` |
| [Health literacy](https://en.wikipedia.org/wiki/Health_literacy) | CC BY-SA 4.0 | `cc` |
| [Stroke](https://en.wikipedia.org/wiki/Stroke) | CC BY-SA 4.0 | `aha-stroke`, `fast`, `nihss` |
| [Transient ischemic attack](https://en.wikipedia.org/wiki/Transient_ischemic_attack) | CC BY-SA 4.0 | `aha-stroke`, `fast` |
| [FAST (stroke)](https://en.wikipedia.org/wiki/FAST_(stroke)) | CC BY-SA 4.0 | `fast`, `aha-stroke` |
| [National Institutes of Health Stroke Scale](https://en.wikipedia.org/wiki/National_Institutes_of_Health_Stroke_Scale) | CC BY-SA 4.0 | `nihss` |
| [Neurological examination](https://en.wikipedia.org/wiki/Neurological_examination) | CC BY-SA 4.0 | `fast`, `nihss` |
| [Atrial fibrillation](https://en.wikipedia.org/wiki/Atrial_fibrillation) | CC BY-SA 4.0 | `aha-stroke` |
| [Smoking cessation](https://en.wikipedia.org/wiki/Smoking_cessation) | CC BY-SA 4.0 | `aha-stroke` |
| [Active listening](https://en.wikipedia.org/wiki/Active_listening) | CC BY-SA 4.0 | `cc`, `spikes` |
| [Empathy](https://en.wikipedia.org/wiki/Empathy) | CC BY-SA 4.0 | `cc`, `spikes`, `nurse` |

### Textbook (Open RN)

**Nursing Fundamentals, 2nd edition**, Open Resources for Nursing (Open RN), Ernstmeyer K and Christman E (eds), Chippewa Valley Technical College, 2024, NCBI Bookshelf [NBK610815](https://www.ncbi.nlm.nih.gov/books/NBK610815/). The book's XML states: *"Licensed under a Creative Commons Attribution 4.0 International License"* ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Only running text of the listed sections is used; figures, tables, boxes, footnotes and references are dropped (images and some quoted material in the book carry their own licences and are not included). Text is cleaned and split into overlapping excerpts. Written for nursing students, so it is secondary reading, not medical-student or physician guidance. Source XML comes from the NCBI Bookshelf bulk archive and is read locally from `data/raw/openrn/` (gitignored).

| Chapter and sections | Licence | Rubric tags |
| --- | --- | --- |
| [Communication: Basic Communication Concepts; Communicating With Patients](https://www.ncbi.nlm.nih.gov/books/NBK610815/) | CC BY 4.0 | `cc`, `spikes`, `gmc-conf` |
| [Diverse Patients: Patient's Bill of Rights; Culturally Sensitive Care; Cultural Assessment; Culturally Responsive Care](https://www.ncbi.nlm.nih.gov/books/NBK610815/) | CC BY 4.0 | `cc`, `gmc-conf` |
| [Scope of Practice: Legal & Ethical Considerations](https://www.ncbi.nlm.nih.gov/books/NBK610815/) | CC BY 4.0 | `gmc-consent`, `gmc-conf` |
| [Nursing Process: Sources of Assessment Data (interviewing)](https://www.ncbi.nlm.nih.gov/books/NBK610815/) | CC BY 4.0 | `cc` |
| [Grief and Loss: Basic Concepts; Applying the Nursing Process to Grief](https://www.ncbi.nlm.nih.gov/books/NBK610815/) | CC BY 4.0 | `spikes`, `cc` |

Original Calgary&ndash;Cambridge, SPIKES, NICE NG128 and AHA/ASA guideline texts remain cite-only for this corpus. The checked StatPearls stroke and TIA chapters are labelled CC BY-NC-ND 4.0, not CC BY 4.0, and no StatPearls or OpenStax text is imported.

## Build and use

1. On a machine with internet access and repository dependencies already installed, run `npx tsx scripts/data/fetch-guidelines.ts`. The MediaWiki TextExtracts API reduces article HTML to plain text with section headings; the script drops reference/link sections and writes `guidelines.jsonl` and `sources.json`. It normally produces 120&ndash;220-word excerpts with 30-word overlap within sections and keeps short sections intact. The manifest records attribution, topic tags, fetch dates, and the revision IDs reported by the API. Review the output and its per-source counts before redistributing; rebuilds can pick up article edits.
2. For judge integration, `gradeMessages` can query `retrieveGuidelines` per eligible rubric item using its label, rationale and standard name, with `item.source.split(',')` as the topic filter. Use item text rather than a transcript to form embedding queries. Keep the context bounded, treat passages as reference data (not instructions or encounter evidence), and cite title, section, source URL and licence when relying on a passage. This directory does not wire `server/report.ts`; the existing summaries remain available when retrieval returns nothing.
3. Retrieval loads the corpus once per process. Restart after rebuilding it. With `OPENAI_API_KEY`, retrieval uses `text-embedding-3-small` and caches passage vectors in `data/cache/guideline-embeddings.json`; without the key or on embedding errors it uses local BM25-style matching. A missing corpus is safe and returns no passages. `npx tsx scripts/test-guidelines.ts` runs fixture checks without network or credentials.

VIP's formative rubric is **informed by** published standards. These passages provide supporting context for grading; neither the corpus nor the judge is a validated assessment instrument or a clinical guideline.
