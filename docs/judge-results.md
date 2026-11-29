# Judge benchmark results

## Summary

- Evaluated 72 synthetic encounters (template), with 216 labelled decisions and 3 runs per judge.
- The highest observed majority-vote accuracy was 85.6 % for openai:gpt-5.4-mini.
- openai:gpt-5.4-mini beat every other candidate.
- Template dialogue repeats authored patterns. Generated paraphrases, when used, carry unverified target labels.
- These results describe this synthetic sample and do not establish agreement with clinicians on real encounters.

## Agreement with gold

| Judge | Accuracy | Transcript bootstrap 95% CI | Eligible accuracy | Macro-F1 | Cohen κ |
| --- | ---: | --- | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 85.6 % | 81.5 % to 89.4 % | 81.1 % | 0.719 | 0.774 |
| ollama:qwen3.5:9b | 63.0 % | 56.0 % to 69.4 % | 51.2 % | 0.472 | 0.432 |

Eligible accuracy covers items presented to the model.

## Null handling and repeatability

| Judge | Gold null n | Correct null | False met | Eligible gold null n | Eligible correct null | Eligible false met | Fleiss κ | Identical | Missing verdicts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 104 | 100.0 % | 0.0 % | 52 | 100.0 % | 0.0 % | 0.889 | 89.0 % | 0 |
| ollama:qwen3.5:9b | 104 | 94.2 % | 0.0 % | 52 | 88.5 % | 0.0 % | 0.299 | 33.5 % | 94 |

## Accuracy by item

| Judge | Item | Decisions | Accuracy | Eligible decisions | Eligible accuracy |
| --- | --- | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | exam_explained | 72 | 69.4 % | 72 | 69.4 % |
| openai:gpt-5.4-mini | lay_language | 72 | 87.5 % | 72 | 87.5 % |
| openai:gpt-5.4-mini | involve_relative | 72 | 100.0 % | 20 | 100.0 % |
| ollama:qwen3.5:9b | exam_explained | 72 | 43.1 % | 72 | 43.1 % |
| ollama:qwen3.5:9b | lay_language | 72 | 61.1 % | 72 | 61.1 % |
| ollama:qwen3.5:9b | involve_relative | 72 | 84.7 % | 20 | 45.0 % |

## Cost and latency

| Judge | Median seconds per transcript | Prompt tokens | Completion tokens | Total USD | Cached calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 1.75 | 424002 | 50901 | – | 0/216 |
| ollama:qwen3.5:9b | 11.97 | 438483 | 86151 | – | 0/216 |

Latency is the original successful completion time. Cost covers scored completions including cached calls.

## Paired comparisons

| A | B | A only correct | B only correct | Exact p | Paired 95% CI (A − B) |
| --- | --- | ---: | ---: | ---: | --- |
| openai:gpt-5.4-mini | ollama:qwen3.5:9b | 52 | 3 | 1.54e-12 | 16.2 % to 29.6 % |

- openai:gpt-5.4-mini beats ollama:qwen3.5:9b (p = 1.54e-12).
