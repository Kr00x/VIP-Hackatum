# Judge benchmark

The benchmark measures how consistently the app’s judge grades three LLM-scored rubric items on synthetic neurology encounters. It uses the app’s real grading prompt and report parser. The rubric is informed by published standards and has no clinical validation from this benchmark.

## How the labels are built

The offline build uses seed 42 and 12 encounters per bundled case. It independently shuffles balanced met, missed, and absent states for each item where the case allows those states. Each state selects an authored piece of dialogue with a corresponding decision point. The patient’s opening and first history answer come from the case. The logs include timestamps, relative presence and exam events so the app can determine which items apply.

| Item | Met | Missed | Absent |
| --- | ---: | ---: | ---: |
| `exam_explained` | 24 | 24 | 24 |
| `lay_language` | 24 | 24 | 24 |
| `involve_relative` | 8 | 8 | 56 |
| **Total** | **56** | **56** | **104** |

The default build contains 72 encounters across six cases, with 216 labels. An exam can include a clear explanation of what the student is checking or an instruction without an explanation. The symptom explanation can use plain language or explain a technical term immediately. A missed variant may name a symptom while leaving the term itself unexplained. In the relative cases, the student can address the relative’s specific worry and respect the patient’s wishes, give a generic acknowledgment and dismiss the relative, or move ahead despite the patient’s objection. Hard variants include indirect exam permission and, where the case includes smoking history, asking about smoking without following up. Permission and smoking are context for the LLM items, with their own rubric checks outside this benchmark.

Each JSONL row contains an ID, case ID, mode, session log, gold verdicts and notes. Gold follows the inserted dialogue and events, making the intended answer inspectable without a judge. For these templates, `lay_language` targets explanations of the symptom or diagnosis. Procedural explanations and jargon spoken by the patient can still make the boundary ambiguous for graders. For `involve_relative`, a case with no available relative gets a null label. The hallway case also includes encounters in which the student gets to the room without encountering the relative. The app still considers the relative item eligible for hallway entry.

## Run it

```sh
npx tsx scripts/data/make-judge-bench.ts --mode template
npx tsx scripts/test-eval-judge.ts
```

Use `--seed`, `--per-case` (at least 10) or `--out` to create another template sample. The test suite uses mocked fetch and checks the benchmark file against the default generator output.

Run the following in a session with access to the configured backends. The OpenAI candidate uses `TEXT_BASE_URL` if set and uses `TEXT_API_KEY` or `OPENAI_API_KEY`. Ollama uses `http://localhost:11434/v1`. The evaluator reads `TEXT_REASONING_EFFORT` as the app does.

```sh
npx tsx scripts/eval-judge.ts --judges openai:gpt-5.4-mini,ollama:qwen3.5:9b --runs 3
```

By default, the evaluator reads `datasets/judge-bench/bench.jsonl`. Use `--bench` to select another file or `--limit N` to smoke-test the first N rows. The rows are ordered by case, so a small prefix can cover only one case. With `--rag`, the evaluator retrieves up to two short guideline excerpts for each eligible item and labels the candidates `+rag`. When the module is missing or yields no excerpts, it warns and runs the base configuration. The app’s standard summaries still follow `REPORT_RAG` in both configurations. Save the first report before running a second configuration if you want to compare the two reports.

Reports go to `docs/judge-results.md` and `datasets/judge-bench/results.json`. Successful raw completions are cached under `data/cache/judge/<judge>/<run>/<id>.json`, with URI-encoded judge names and a fingerprint covering the endpoint and request body. RAG excerpts are cached by query and corpus content. Stable requests reuse the cache and preserve the original completion latency and usage. Latency covers the successful request. USD cost uses reported provider cost or an estimate from the provider’s token counts and rates you supply in `JUDGE_COST_RATES`. Its value is JSON such as `{"openai:your-model":[2,8]}`, with example input and output prices per million tokens. Local compute and any charges for retries or retrieval are outside the reported cost.

To generate a second dataset, run:

```sh
npx tsx scripts/data/make-judge-bench.ts --mode llm --model gpt-5.4
```

This rewrites the dialogue against the case and the assigned rubric targets, preserves the event structure, and records the generator model on every row. It writes `bench-llm.jsonl` by default. Configure it through `JUDGE_GENERATOR_MODEL`, `JUDGE_GENERATOR_BASE_URL` and `JUDGE_GENERATOR_API_KEY`, or use `--model` and `--base-url`. The endpoint and key fall back to the text backend settings. Use human review to confirm that the assigned labels survived rewriting. The evaluator rejects a candidate that matches a generator listed in the benchmark, including recognizable dated snapshots. Use the template bench if you want to include GPT-5.4 while also using it to generate the separate paraphrase dataset.

## Read the results

- Accuracy, Cohen’s κ, per-item scores and null handling compare the strict majority verdict across runs with gold. A missing verdict or a vote without a strict majority counts as incorrect, including when gold is null. Macro-F1 averages the true and false classes on binary gold, where a null prediction is a miss.
- Overall agreement includes gold nulls for items the app considers inapplicable. These resolve to null before the model grades them. Use the eligible accuracy and eligible null-handling columns to see model performance directly. Fleiss κ and identical-verdict rates use eligible decisions across runs. With one run, repeatability is unavailable.
- The 95% accuracy interval resamples whole transcripts with replacement 2,000 times with a fixed seed. Exact McNemar tests use decisions where only one candidate’s majority vote matches gold. A pairwise winner requires two-sided `p < 0.05` and a paired transcript-bootstrap interval for the accuracy difference that excludes zero in the same direction. A result labelled “no significant difference” means the comparison failed at least one of those criteria. It does not establish equivalence.
- McNemar treats the discordant decisions as independent. Multiple items come from the same transcript, and transcripts reuse cases and templates. The paired bootstrap accounts for clustering within transcripts, with uncertainty still conditional on these six cases and the authored wording. Pairwise p-values are unadjusted for multiple comparisons.
- This benchmark measures agreement with synthetic labels on a small case set. It cannot establish clinician agreement, educational validity, or performance on real conversations. A real-encounter evaluation would need independently rated transcripts and a way to resolve rater disagreements.
