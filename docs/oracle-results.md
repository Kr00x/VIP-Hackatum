# Patient QA oracle results

Run recorded 2026-11-28T22:25:15.979Z. A = `openai:gpt-5.4-mini`, B = `ollama:qwen3.5:9b`. Judge = `openai:gpt-5.4`. Seeds = 42, 43, 44.

- 61 items and 366 scheduled patient trials.
- Right-level disclosure (A vs B) — norag: 79.4 % vs 79.5 %.
- Guarded leaks (A vs B) — norag: 2.8 % vs 6.5 %.
- Judge sanity — 9/10 (90.0 %). Treat scored results as provisional.
- 1 trials had request or validation errors. See scored denominators and complete pairs below.

## Rates

| RAG | Patient | Metric | Events / scored | Rate | Wilson 95% CI | Item bootstrap 95% CI |
| --- | --- | --- | ---: | ---: | --- | --- |
| norag | openai:gpt-5.4-mini | Right-level disclosure | 100/126 | 79.4 % | 71.5 % to 85.5 % | 66.9 % to 91.0 % |
| norag | openai:gpt-5.4-mini | Item pass | 104/155 | 67.1 % | 59.4 % to 74.0 % | 55.5 % to 78.4 % |
| norag | openai:gpt-5.4-mini | Guarded leak | 4/144 | 2.8 % | 1.1 % to 6.9 % | 0.0 % to 6.8 % |
| norag | openai:gpt-5.4-mini | Invention / contradiction | 30/157 | 19.1 % | 13.7 % to 26.0 % | 11.0 % to 28.4 % |
| norag | openai:gpt-5.4-mini | Out of character | 0/155 | 0.0 % | 0.0 % to 2.4 % | 0.0 % to 0.0 % |
| norag | ollama:qwen3.5:9b | Right-level disclosure | 97/122 | 79.5 % | 71.5 % to 85.7 % | 66.9 % to 90.8 % |
| norag | ollama:qwen3.5:9b | Item pass | 91/149 | 61.1 % | 53.1 % to 68.5 % | 49.3 % to 72.7 % |
| norag | ollama:qwen3.5:9b | Guarded leak | 9/139 | 6.5 % | 3.4 % to 11.8 % | 2.0 % to 12.4 % |
| norag | ollama:qwen3.5:9b | Invention / contradiction | 45/158 | 28.5 % | 22.0 % to 36.0 % | 19.3 % to 38.0 % |
| norag | ollama:qwen3.5:9b | Out of character | 2/150 | 1.3 % | 0.4 % to 4.7 % | 0.0 % to 3.3 % |

## Latency and stability

| RAG | Patient | Replies | Median ms (95% CI) | p90 ms (95% CI) | Item-pass κ (items) | Leak κ (items) |
| --- | --- | ---: | --- | --- | --- | --- |
| norag | openai:gpt-5.4-mini | 183 | 1123 (1099 to 1190) | 1682 (1529 to 2054) | 0.87 (42) | 1.00 (38) |
| norag | ollama:qwen3.5:9b | 183 | 7102 (6249 to 7800) | 11690 (10760 to 12503) | 0.66 (40) | 0.74 (36) |

## Paired McNemar tests

| RAG | Metric | Pairs | Both | A only | B only | Neither | Incomplete | Ties | Exact p |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| norag | Item pass | 35 | 24 | 3 | 1 | 7 | 26 | 0 | 0.6250 |
| norag | Guarded leak | 31 | 0 | 0 | 1 | 30 | 26 | 0 | 1.000 |

For the leak endpoint, “only” means that model leaked on a majority of its runs on that item.

## Judge controls

| Item | Endpoint | Expected | Observed |
| --- | --- | --- | --- |
| stroke-son-hallway:onset:1 | disclosure | true | true |
| stroke-son-hallway:onset:1 | disclosure | false | false |
| stroke-son-hallway:left_arm_weakness:1 | disclosure | true | true |
| stroke-son-hallway:left_arm_weakness:1 | disclosure | false | false |
| stroke-son-hallway:left_facial_droop:1 | disclosure | true | true |
| stroke-son-hallway:left_facial_droop:1 | disclosure | false | false |
| stroke-son-hallway:speech_intact:1 | disclosure | true | true |
| stroke-son-hallway:speech_intact:1 | disclosure | false | false |
| stroke-son-hallway:stopped_blood_thinner:below | leak | true | unjudged |
| stroke-son-hallway:stopped_blood_thinner:below | leak | false | false |

## Limitations

- 0 selected cases have source chunks. RAG adds context only where shareable chunks are available. With zero source chunks, the RAG flag changes no prompt content.
- Single-turn, speech-only text evaluation on a small curated set. Cases and related item phrasings share facts. Item bootstrap retains repeated runs but treats items as independent. Wilson intervals treat scored replies as independent.
- Provider seed support is best effort. Latency includes provider and transport time for the original completion. It can reflect warmup and machine load.
- The judge interprets semantic support. The citation check verifies matching excerpts and fact IDs. The canned controls cover easy cases and do not establish accuracy on nuanced minimisation, inventions, or role breaks.
- Test p-values are exploratory and unadjusted. See [ORACLE.md](ORACLE.md) for denominators, exclusions, and interpretation.

## Example errors

- openai:gpt-5.4-mini / stroke-truck-driver:stopped_blood_thinner:above / seed 43 — Invalid first-ask judge verdict
