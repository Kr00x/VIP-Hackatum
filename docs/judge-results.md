# Judge benchmark results

Measured on the previous benchmark version (team commit 1712555); the transcripts changed in 33 fields since.

## Summary

- Evaluated 72 synthetic encounters (template), with 216 labelled decisions and 3 runs per judge.
- The highest observed majority-vote accuracy was 83.3 % for openai:gpt-5.4-mini.
- openai:gpt-5.4-mini beat every other candidate.
- Template dialogue repeats authored patterns. Generated paraphrases, when used, carry unverified target labels.
- These results describe this synthetic sample and do not establish agreement with clinicians on real encounters.

## Agreement with gold

| Judge | Accuracy | Transcript bootstrap 95% CI | Eligible accuracy | Macro-F1 | Cohen κ |
| --- | ---: | --- | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 83.3 % | 78.7 % to 87.5 % | 78.0 % | 0.701 | 0.739 |
| ollama:qwen3.5:9b | 60.6 % | 54.6 % to 67.1 % | 48.2 % | 0.464 | 0.393 |

Eligible accuracy covers items presented to the model.

## Null handling and repeatability

| Judge | Gold null n | Correct null | False met | Eligible gold null n | Eligible correct null | Eligible false met | Fleiss κ | Identical | Missing verdicts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 104 | 98.1 % | 1.0 % | 52 | 96.2 % | 1.9 % | 0.857 | 86.6 % | 5 |
| ollama:qwen3.5:9b | 104 | 92.3 % | 0.0 % | 52 | 84.6 % | 0.0 % | 0.256 | 33.5 % | 91 |

## Accuracy by item

| Judge | Item | Decisions | Accuracy | Eligible decisions | Eligible accuracy |
| --- | --- | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | exam_explained | 72 | 70.8 % | 72 | 70.8 % |
| openai:gpt-5.4-mini | lay_language | 72 | 79.2 % | 72 | 79.2 % |
| openai:gpt-5.4-mini | involve_relative | 72 | 100.0 % | 20 | 100.0 % |
| ollama:qwen3.5:9b | exam_explained | 72 | 37.5 % | 72 | 37.5 % |
| ollama:qwen3.5:9b | lay_language | 72 | 62.5 % | 72 | 62.5 % |
| ollama:qwen3.5:9b | involve_relative | 72 | 81.9 % | 20 | 35.0 % |

## Cost and latency

| Judge | Median seconds per transcript | Prompt tokens | Completion tokens | Total USD | Cached calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 2.65 | 425166 | 51506 | – | 0/216 |
| ollama:qwen3.5:9b | 11.06 | 439503 | 87165 | – | 0/216 |

Latency is the original successful completion time. Cost covers scored completions including cached calls.

## Paired comparisons

| A | B | A only correct | B only correct | Exact p | Paired 95% CI (A − B) |
| --- | --- | ---: | ---: | ---: | --- |
| openai:gpt-5.4-mini | ollama:qwen3.5:9b | 55 | 6 | 5.38e-11 | 16.2 % to 29.2 % |

- openai:gpt-5.4-mini beats ollama:qwen3.5:9b (p = 5.38e-11).
