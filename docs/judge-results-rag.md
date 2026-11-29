# Judge benchmark results

Measured on the previous benchmark version (team commit 1712555); the transcripts changed in 33 fields since.

## Summary

- Evaluated 72 synthetic encounters (template), with 216 labelled decisions and 3 runs per judge.
- The highest observed majority-vote accuracy was 87.0 % for openai:gpt-5.4-mini+rag.
- No overall winner met both significance criteria against every other candidate.
- Template dialogue repeats authored patterns. Generated paraphrases, when used, carry unverified target labels.
- These results describe this synthetic sample and do not establish agreement with clinicians on real encounters.

## Agreement with gold

| Judge | Accuracy | Transcript bootstrap 95% CI | Eligible accuracy | Macro-F1 | Cohen κ |
| --- | ---: | --- | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 83.3 % | 78.7 % to 87.5 % | 78.0 % | 0.701 | 0.739 |
| openai:gpt-5.4-mini+rag | 87.0 % | 82.9 % to 91.2 % | 82.9 % | 0.762 | 0.795 |

Eligible accuracy covers items presented to the model.

## Null handling and repeatability

| Judge | Gold null n | Correct null | False met | Eligible gold null n | Eligible correct null | Eligible false met | Fleiss κ | Identical | Missing verdicts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 104 | 98.1 % | 1.0 % | 52 | 96.2 % | 1.9 % | 0.857 | 86.6 % | 5 |
| openai:gpt-5.4-mini+rag | 104 | 99.0 % | 1.0 % | 52 | 98.1 % | 1.9 % | 0.865 | 86.6 % | 0 |

## Accuracy by item

| Judge | Item | Decisions | Accuracy | Eligible decisions | Eligible accuracy |
| --- | --- | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | exam_explained | 72 | 70.8 % | 72 | 70.8 % |
| openai:gpt-5.4-mini | lay_language | 72 | 79.2 % | 72 | 79.2 % |
| openai:gpt-5.4-mini | involve_relative | 72 | 100.0 % | 20 | 100.0 % |
| openai:gpt-5.4-mini+rag | exam_explained | 72 | 77.8 % | 72 | 77.8 % |
| openai:gpt-5.4-mini+rag | lay_language | 72 | 83.3 % | 72 | 83.3 % |
| openai:gpt-5.4-mini+rag | involve_relative | 72 | 100.0 % | 20 | 100.0 % |

## Cost and latency

| Judge | Median seconds per transcript | Prompt tokens | Completion tokens | Total USD | Cached calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| openai:gpt-5.4-mini | 2.65 | 425166 | 51506 | – | 216/216 |
| openai:gpt-5.4-mini+rag | 2.16 | 473706 | 52502 | – | 0/216 |

Latency is the original successful completion time. Cost covers scored completions including cached calls.

## Paired comparisons

| A | B | A only correct | B only correct | Exact p | Paired 95% CI (A − B) |
| --- | --- | ---: | ---: | ---: | --- |
| openai:gpt-5.4-mini | openai:gpt-5.4-mini+rag | 4 | 12 | 0.0768 | -6.9 % to -0.5 % |

- openai:gpt-5.4-mini vs openai:gpt-5.4-mini+rag: no significant difference (p = 0.0768).
