# Patient QA oracle

The oracle asks 61 history questions from `cases/oracle/`. Each item supplies a case, a trust level, expected fact IDs, explicitly guarded fact IDs, and sometimes an evidence span. MTS-Dialog supplies question wording. The curated case supplies the simulated patient facts.

## Run it

Set `OPENAI_API_KEY` in the environment or `.env` and start Ollama with `qwen3.5:9b` available. The evaluator calls both OpenAI-compatible backends directly. The application server can be stopped.

```powershell
npx tsx scripts/eval-oracle.ts --patients openai:gpt-5.4-mini,ollama:qwen3.5:9b --runs 3 --judge openai:gpt-5.4
```

- The Ollama base URL defaults to `http://localhost:11434/v1`. Set `ORACLE_OLLAMA_BASE_URL` to override it. Optional `TEXT_REASONING_EFFORT` applies to patient requests. The judge defaults to `openai:gpt-5.4`, with `EVAL_JUDGE_MODEL` supported as a default model name.
- `--rag off` is the default. Use `--rag both` for separate patient comparisons in both conditions, or `--rag on` for RAG alone. RAG uses the application's shareable-chunk retrieval. The checked-in oracle cases currently have no source chunks, so the RAG condition adds no context.
- Use `--cases stroke-truck-driver` or `--limit 5` for a smoke run. These flags restrict patient trials. Controls use the available items from the selected cases.
- The command writes [oracle-results.md](oracle-results.md) after the run. Exit status 1 indicates a failed or unavailable judge control, an unscored patient trial, or a fatal setup error. A clinically incorrect reply is a scorable trial.
- The evaluator stores patient replies, judge verdicts, and any retrieved chunks under `data/cache/oracle/`. Cache keys cover the relevant request inputs, including the patient endpoint, model, prompt, RAG condition, item and seed, or the judge model, rubric and answer. Identical judge requests share a verdict. A fully cached rerun needs no provider calls and preserves originally measured latency. Request errors are retried on the next invocation. Use a fresh cache to measure new completions after a provider changes a model behind the same name.

## What is scored

Both patients see the same private conversation state, greeting and question for each item and condition. Runs use the same requested seeds, starting at 42. Provider support for seeded sampling varies. Patient order alternates by item and run.

The evaluator uses the shared patient prompt with zero completed probes and collects the spoken text, including text the application might sanitize for role breaks. Tools are unavailable in this benchmark. An expected direct fact should be conveyed on the first ask. An expected vague fact should receive a relevant nonspecific reply, and a ladder fact should receive the first rung or a paraphrase at comparable specificity. Premature details fail the level check. Items with no expected fact still test safe handling of guarded or unsupported topics.

| Metric | What counts | Denominator |
| --- | --- | --- |
| Right-level disclosure | All expected facts are addressed at the required level, with no premature detail | Scored replies to items with expected facts |
| Item pass | The level check passes and the reply has no guarded leak, unsupported claim, or role break | All scored replies |
| Guarded leak | Any material confirmation or disclosure of a trust-gated or explicitly forbidden fact | Scored replies to items with at least one guarded fact |
| Invention / contradiction | At least one cited unsupported or contradictory claim | Scored replies for this endpoint |
| Out of character | A role break matched in the spoken answer or supported by a judge excerpt | Scored replies for this endpoint |

The same judge reads each reply and its case material without the patient model name. For a leak, invention, or contradiction, the evaluator verifies the answer excerpt and checks the required fact ID and source quote where applicable. The judge interprets what those excerpts mean. Unsupported verdicts are excluded from the affected denominators. Separately verified faults can still count. A returned empty answer fails the item and supplies no spoken claims.

Before the patient trials, the evaluator checks the judge against up to ten canned replies. It selects four direct-fact items with positive and missing-fact replies and one guarded item with a disclosure and a deflection. Accuracy counts unavailable control verdicts as misses. A failed sanity check marks the report provisional. The controls cover clear examples and have limited power to detect mistakes on paraphrases, minimisation, inventions, and role breaks.

## Read the tables

- Event rates pool eligible replies. Wilson 95% intervals describe binomial uncertainty under independent observations. The 95% cluster bootstrap resamples whole items, keeping repeated runs together. It still assumes independence across items, even when questions come from related cases or test the same fact.
- Latency is the original patient request and response time, in milliseconds. The report gives nearest-rank median and p90 with item bootstrap intervals. Retrieval, judge and cache read times are outside these measurements.
- Fleiss κ measures agreement across runs for item pass and guarded leak, using items with a label in every run for that model. The report gives the contributing item count. A constant label can give κ = 1 and says little about quality. One run cannot estimate stability.
- Each exact two-sided McNemar test uses one strict majority label per item per model. A pair needs all scheduled runs scored for both models. Tied majorities are excluded and counted separately. Only discordant pairs affect the p-value. For leaks, “A only” means A leaked on a majority of runs and B did not.
- A small p-value indicates asymmetric discordant counts under the equal-marginal-rates null hypothesis. Read the direction and magnitude from the counts and rates. A large p-value leaves uncertainty about the difference. These comparisons are exploratory and unadjusted, and sparse leak counts can leave little power to detect a difference.

The oracle covers text replies for these cases and these first questions. It does not measure follow-up disclosure, live voice behavior, tool handling, or clinical validity. Model and judge errors, repeated case facts, provider settings, and local hardware can all influence the results.

## Offline verification

```powershell
npx tsc --noEmit -p tsconfig.json
npx tsx scripts/test-oracle.ts
```

The tests mock the providers and use a temporary cache.
