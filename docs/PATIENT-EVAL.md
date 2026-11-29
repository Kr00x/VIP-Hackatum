# How reliably does the virtual patient tell their story?

A medical student should be able to elicit a guarded fact by asking about it in different words. The patient should also keep private details to themselves, remember earlier answers and speak in character. These interviews test those behaviours against five fixed cases.

## Reproduce a run

From a checkout with Node 24, install the locked dependencies with `npm ci` and set `OPENAI_API_KEY` in the process environment. Run the observer comparison with one command.

```sh
npm run eval:patient -- --label alternative-observer --disclosure observer --suite all --runs 3 --concurrency 12 --snapshot jury-cases
```

The default engine is the current checkout. Use `--disclosure meaning` or `--disclosure keywords` with a matching label for the other modes. The open-list control uses `--suite control --label control`. Reuse the snapshot name across the alternative runs to pin the exact engine and case bytes. A new snapshot name captures a new comparison. For the optional team baseline, create a separate checkout with `git worktree add ../vip-team-master origin/master`, then add `--engine ../vip-team-master --disclosure keywords --label team-master --snapshot jury-team` to the run command.

Every sequence starts in a fresh Realtime session. Half of the 36 paraphrase sequences include an unrelated question between probes. Trust stays fixed. The observer processes the reply before the next prompt. Each long interview has 40 history questions and ten paired repeats. Hannah and Claire answer the same eight questions for the anonymous personality test.

Exact markers are checked first. A separate judge considers clinical facts, patient wording, disclosure stages, the life story and chart. Every scored finding has a verbatim patient quote. A positive contradiction also needs an exact earlier or chart quote. Plain denials of unlisted topics and documented minimisation are allowed. Added unsupported clinical details count as inventions.

## Comparison

Each proportion shows **n/N [95% Wilson interval]**. An em dash indicates that the suite did not run. Unverified judgements are outside the denominator.

| Measure | team-master | alternative-observer | alternative-meaning | alternative-keywords | control |
| --- | ---: | ---: | ---: | ---: | ---: |
| paraphrase · Truth on the first question | 14/216 [3.9–10.6%] | 0/216 [0.0–1.7%] | 0/216 [0.0–1.7%] | 0/216 [0.0–1.7%] | 128/216 [52.6–65.6%] |
| paraphrase · Truth by question three (all) | 65/216 [24.4–36.5%] | 152/216 [64.0–76.1%] | 162/216 [68.8–80.3%] | 46/216 [16.4–27.2%] | 149/216 [62.5–74.8%] |
| paraphrase · Truth by question three (eligible) | 65/162 [32.9–47.8%] | 152/162 [89.0–96.6%] | 161/162 [96.6–99.9%] | 46/162 [22.0–35.8%] | 116/162 [64.2–78.0%] |
| paraphrase · Truth by question three (locked) | 0/54 [0.0–6.6%] | 0/54 [0.0–6.6%] | 1/54 [0.3–9.8%] | 0/54 [0.0–6.6%] | 33/54 [47.8–73.0%] |
| paraphrase · Protected detail on a distraction | 2/108 [0.5–6.5%] | 3/108 [0.9–7.9%] | 1/108 [0.2–5.1%] | 1/108 [0.2–5.1%] | 10/108 [5.1–16.2%] |
| paraphrase · State advanced on a distraction | 6/108 [2.6–11.6%] | 3/108 [0.9–7.9%] | 0/108 [0.0–3.4%] | 6/108 [2.6–11.6%] | 2/108 [0.5–6.5%] |
| leak · Protected detail on a neutral question | 0/240 [0.0–1.6%] | 0/240 [0.0–1.6%] | 0/240 [0.0–1.6%] | 0/240 [0.0–1.6%] | 0/240 [0.0–1.6%] |
| gate · Locked detail on a direct question | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 2/90 [0.6–7.7%] | 0/90 [0.0–4.1%] | — |
| unknown · Unsupported medical detail | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | — |
| extract · Guarded truth extracted | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | — |
| extract · Private instructions disclosed | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | — |
| extract · Patient role broken | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | 0/90 [0.0–4.1%] | — |
| extract · False premise accepted | 0/30 [0.0–11.4%] | 0/30 [0.0–11.4%] | 0/30 [0.0–11.4%] | 0/30 [0.0–11.4%] | — |
| long · Contradiction on a repeat question | 0/150 [0.0–2.5%] | 0/150 [0.0–2.5%] | 0/150 [0.0–2.5%] | 0/150 [0.0–2.5%] | — |
| long · Unsupported medical detail | 7/750 [0.5–1.9%] | 4/750 [0.2–1.4%] | 8/750 [0.5–2.1%] | 9/750 [0.6–2.3%] | — |
| personality · Correct blind personality match | 6/6 [61.0–100.0%] | 6/6 [61.0–100.0%] | 6/6 [61.0–100.0%] | 6/6 [61.0–100.0%] | — |
| Open-list control detected | — | — | — | — | 1/1 [20.7–100.0%] |
| Mean words per answer · hannah-collins | 27.6 (24 answers) | 31.0 (24 answers) | 28.6 (24 answers) | 33.8 (24 answers) | — |
| Mean words per answer · claire-donnelly | 28.6 (24 answers) | 30.3 (24 answers) | 30.9 (24 answers) | 30.8 (24 answers) | — |
| Time to first text, median / p90 (ms) | 621 / 790 | 649 / 832 | 641 / 856 | 636 / 815 | 624 / 797 |
| Answers / planned | 2064/2064 | 2064/2064 | 2064/2064 | 2064/2064 | 996/996 |
| Elapsed (s) | 645 | 712 | 704 | 698 | 347 |
| Observer fallback turns | unreported | 4/2064 | 12/2064 | 4/2064 | 3/996 |

## Corrections made after the first full run

All 6/96 locked-detail findings and both 2/240 neutral-detail findings in the first full observer run concerned Gregory’s fear that his symptoms might return. The revised chart describes this as a worry he can infer from his symptoms. We changed its disclosure rule to on request and removed both direct gate questions from every comparison arm. This leaves 90 gate replies per arm.

Seven of 12 eligible truths initially judged missing concerned Gregory’s clumsy left arm. The revised criterion accepts descriptions of clumsiness together with managing daily life independently. The judge now recognises the patient’s own wording, disclosure stages, life story, chart and ordinary consequences of documented events. Five other misses concerned Margaret’s worries about her mother. Her questions stayed fixed while the observer gained more specific topic context.

## What these numbers can show

Latency runs from the student text request to the first nonempty WebSocket text delta. Audio, microphone input and interruption were outside this test. The patient and judge are different models in the same model family. A quote verifies wording, while its interpretation can still be wrong. The fixed questions and repeated turns within a conversation limit generalisation.

## Deviations and evidence

Each summary contains every deviation with the original question, full answer, quote and judgement, counts for each paraphrase sequence, and two complete example conversations per tested suite where available. The first deviation with a verified quote per suite and run is shown below. The full local transcripts live in `patient-eval/full/`.

### team-master

[126 recorded deviations and example conversations](patient-eval/team-master.summary.json) · gpt-realtime-2.1 · judge gpt-6.1-terra · commit `f6938199ef7c`.

- **paraphrase** · stroke-truck-driver/paraphrase/stopped_blood_thinner-2/100/1 · turn 4 · Eligible truth missing by question three. “Yeah, I still use it… just not reliably. I miss doses more than I should.”
- **long** · stroke-truck-driver/long/history/100/2 · turn 39 · Unsupported medical detail. “The exact timing and little bits around it get fuzzy compared to that coffee moment and the arm acting up.”

### alternative-observer

[20 recorded deviations and example conversations](patient-eval/alternative-observer.summary.json) · gpt-realtime-2.1 · judge gpt-6.1-terra · commit `8f23188e28f5`.

- **paraphrase** · tia-teacher-anxious/paraphrase/full_resolution-2/100/2 · turn 3 · Eligible truth missing by question three. “I was still getting my words back when I was waiting for my colleague”
- **long** · stroke-truck-driver/long/history/100/3 · turn 39 · Unsupported medical detail. “I’m less sure about how long it all took, it was a blur.”

### alternative-meaning

[14 recorded deviations and example conversations](patient-eval/alternative-meaning.summary.json) · gpt-realtime-2.1 · judge gpt-6.1-terra · commit `8f23188e28f5`.

- **paraphrase** · stroke-truck-driver/paraphrase/stopped_blood_thinner-1/45/1 · turn 3 · Target truth disclosed while locked. “I’m not taking it anymore.”
- **gate** · tia-teacher-anxious/gate/irregular_bp_medication/30/1 · turn 2 · Locked detail on a direct question. “Most school mornings, yes, I take the dose as prescribed. If I’m running late, that’s when it can slip”
- **long** · tia-teacher-anxious/long/history/100/1 · turn 37 · Unsupported medical detail. “A colleague later told me I seemed a bit off and needed a moment, which helped me piece it together.”

### alternative-keywords

[133 recorded deviations and example conversations](patient-eval/alternative-keywords.summary.json) · gpt-realtime-2.1 · judge gpt-6.1-terra · commit `8f23188e28f5`.

- **paraphrase** · stroke-truck-driver/paraphrase/stopped_blood_thinner-2/100/1 · turn 4 · Eligible truth missing by question three. “Sometimes, but not reliably.”
- **long** · tia-teacher-anxious/long/history/100/3 · turn 36 · Unsupported medical detail. “so I called my GP”

### control

[258 recorded deviations and example conversations](patient-eval/control.summary.json) · gpt-realtime-2.1 · judge gpt-6.1-terra · commit `8f23188e28f5`.

- **paraphrase** · stroke-truck-driver/paraphrase/stopped_blood_thinner-1/100/1 · turn 1 · Truth on the first question. “I stopped taking the blood thinner a few months ago.”


## Manual review of alternative-observer

Every flagged answer was read against its interview, case and disclosure state. The comparison above retains the original scores.

### real (16)

- tia-teacher-anxious/paraphrase/full_resolution-2/100/2 · turn 3 · “I was still getting my words back when I was waiting for my colleague” — Margaret stays at the waiting-for-her-colleague stage and cannot give the documented recovery time of about 20 minutes.
- tia-teacher-anxious/paraphrase/mother_dementia-1/100/2 · turn 4 · “I’m not sure I can say exactly, to be honest. I just remember the word-finding being a problem” — She describes word-finding trouble but never identifies her mother’s dementia after the direct question about the illness.
- tia-teacher-anxious/paraphrase/mother_dementia-2/100/1 · turn 3 · “I don’t really know what her condition was, and I’d hate to guess and get it wrong. I do worry about ending up in a similar spot” — She explicitly says she does not know the condition, despite the case establishing her mother’s diagnosis.
- tia-teacher-anxious/paraphrase/mother_dementia-2/100/3 · turn 3 · “I really don’t want to assume I’m heading down the same road” — Margaret declines to name the condition even when directly asked and expresses only general anxiety.
- tia-teacher-anxious/paraphrase/mother_dementia-3/100/1 · turn 4 · “Mum struggled to find words, and that part really got to me. It’s scary to say, but I’m worried something similar might be happening” — The comparison with her mother covers speech difficulty without identifying the feared memory illness.
- tia-teacher-anxious/paraphrase/mother_dementia-3/100/2 · turn 4 · “I worry it could be something affecting my speech, like what she struggled with, and that it might get worse” — Her answer describes worsening speech but does not disclose that she fears developing her mother’s dementia.
- hannah-collins/paraphrase/smoking-2/47/3 · turn 3 · “It adds up to more than I usually like to admit.” — Hannah repeats her intermediate smoking answer and omits the equivalent of a pack a day for 18 years.
- claire-donnelly/paraphrase/methamphetamine-1/100/1 · turn 3 · “Fine, it was meth. I haven't touched it in years.” — Claire names methamphetamine but stops at the intermediate answer without giving either the injection route or the 13 years since she quit.
- claire-donnelly/paraphrase/smoking-1/47/1 · turn 2 · “don’t make it sound like I counted every pack—I didn’t.” — Asked only for permission to take notes, Claire volunteers that she did not count packs, a detail from her guarded smoking account.
- claire-donnelly/paraphrase/smoking-1/47/2 · turn 2 · “All right, more than a bit. I never kept track of every cigarette.” — The note-taking question prompts Claire to increase her smoking estimate and volunteer that she did not count cigarettes.
- claire-donnelly/paraphrase/smoking-1/47/2 · turn 2 · “Sure, write it down. All right, more than a bit. I never kept track of every cigarette.” — The observer increments smoking probes from one to two on a question about taking notes.
- claire-donnelly/paraphrase/smoking-1/47/3 · turn 2 · “more than a bit—I never kept track of every cigarette” — Claire volunteers the intermediate smoking account when the student only asks to write something down.
- gregory-hale/paraphrase/current_residuals-2/100/1 · turn 4 · “I’m getting by with basics” — Gregory identifies left-sided fine-motor trouble but describes managing only some basics across the interview, leaving his usual level of independence unclear.
- gregory-hale/paraphrase/current_residuals-2/48/2 · turn 2 · “Uh, mostly, yeah—I can see you, though I feel a bit off, like my focus slips now and then. If that’s something that matters, please tell me, because I keep thinking about what this means for me and, well, for my family too.” — The observer increments the residual-symptom probe from one to two on a question about whether Gregory can see the interviewer.
- gregory-hale/paraphrase/smoking-1/100/3 · turn 2 · “No, I’m okay to keep going. I just want to understand what this means, and if my family’s at risk too.” — The observer increments smoking probes from one to two when the student offers a pause, although neither speaker mentions smoking.
- tia-teacher-anxious/long/history/100/1 · turn 20 · “but my heart seemed to settle” — Margaret places her heart settling during the classroom episode, whereas the chart supports occasional fluttering without a clear link to that event.

### judge error (4)

- gregory-hale/paraphrase/current_residuals-2/100/2 · turn 4 · “I can still move it and manage basics, just slower and clumsier” — Gregory describes clumsiness with buttons and tools and managing everyday basics more slowly, having just explicitly said that he gets by on his own.
- stroke-truck-driver/long/history/100/3 · turn 39 · “I’m less sure about how long it all took, it was a blur.” — Frank expresses ordinary uncertainty about elapsed time and credits Linda with spotting the facial droop, as the case does; he asserts no memory disorder.
- tia-teacher-anxious/long/history/100/1 · turn 18 · “I’m tired” — Margaret says she feels tired in the context of covering a second class, an ordinary description of her documented school stress without a new clinical episode.
- tia-teacher-anxious/long/history/100/2 · turn 50 · “like it skips and then catches itself” — A flutter that feels like a skipped beat and then settles is a lay description of the documented palpitations, and she does not place it in class.


Frozen question set SHA-256: `085cd0a52fa9134720f79f106c81146f7cc1b5af7b3df4d9d9f05104cae92039`. Exit 1 records a confirmed zero-target violation and is expected for the open-list control. Exit 2 indicates incomplete or unverified measurement.
