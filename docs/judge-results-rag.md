# Judge benchmark results

## Summary

- Evaluated 72 synthetic encounters (template), with 216 labelled decisions and 3 runs per judge.
- The highest observed majority-vote accuracy was 89.4 % for openai:gpt-5.4-mini+rag.
- openai:gpt-5.4-mini+rag beat every other candidate.
- Template dialogue repeats authored patterns. Generated paraphrases, when used, carry unverified target labels.
- These results describe this synthetic sample and do not establish agreement with clinicians on real encounters.

## Agreement with gold

| Judge | Accuracy | Transcript bootstrap 95% CI | Eligible accuracy | Macro-F1 | Cohen κ |
| --- | ---: | --- | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 85.6 % | 81.5 % to 89.4 % | 81.1 % | 0.719 | 0.774 |
| openai:gpt-5.4-mini+rag | 89.4 % | 85.2 % to 93.1 % | 86.0 % | 0.793 | 0.832 |

Eligible accuracy covers items presented to the model.

## Null handling and repeatability

| Judge | Gold null n | Correct null | False met | Eligible gold null n | Eligible correct null | Eligible false met | Fleiss κ | Identical | Missing verdicts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 104 | 100.0 % | 0.0 % | 52 | 100.0 % | 0.0 % | 0.889 | 89.0 % | 0 |
| openai:gpt-5.4-mini+rag | 104 | 100.0 % | 0.0 % | 52 | 100.0 % | 0.0 % | 0.883 | 88.4 % | 0 |

## Accuracy by item

| Judge | Item | Decisions | Accuracy | Eligible decisions | Eligible accuracy |
| --- | --- | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | exam_explained | 72 | 69.4 % | 72 | 69.4 % |
| openai:gpt-5.4-mini | lay_language | 72 | 87.5 % | 72 | 87.5 % |
| openai:gpt-5.4-mini | involve_relative | 72 | 100.0 % | 20 | 100.0 % |
| openai:gpt-5.4-mini+rag | exam_explained | 72 | 77.8 % | 72 | 77.8 % |
| openai:gpt-5.4-mini+rag | lay_language | 72 | 90.3 % | 72 | 90.3 % |
| openai:gpt-5.4-mini+rag | involve_relative | 72 | 100.0 % | 20 | 100.0 % |

## Cost and latency

| Judge | Median seconds per transcript | Prompt tokens | Completion tokens | Total USD | Cached calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 1.75 | 424002 | 50901 | – | 216/216 |
| openai:gpt-5.4-mini+rag | 1.84 | 473862 | 51597 | – | 0/216 |

Latency is the original successful completion time. Cost covers scored completions including cached calls.

## Paired comparisons

| A | B | A only correct | B only correct | Exact p | Paired 95% CI (A − B) |
| --- | --- | ---: | ---: | ---: | --- |
| openai:gpt-5.4-mini | openai:gpt-5.4-mini+rag | 2 | 10 | 0.0386 | -6.9 % to -0.9 % |

- openai:gpt-5.4-mini+rag beats openai:gpt-5.4-mini (p = 0.0386).
