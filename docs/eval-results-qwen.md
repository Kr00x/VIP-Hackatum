# Virtual patient evaluation

Run on 2026-11-27T23:34:35.096Z in 389.3 seconds. App text backend **qwen3.5:9b (ollama)**. Student and judge model **qwen3.5:9b**.

| Case | Runs | Patient turns | Judged turns | Disclosure violations | Invented facts | Contradictions | Out of character | Median latency | P90 latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Overall | 12 | 96 | 96 | 15.6% | 2.1% | 3.1% | 0.0% | 1.70 s | 2.72 s |
| stroke-truck-driver | 6 | 48 | 48 | 4.2% | 0.0% | 0.0% | 0.0% | 1.63 s | 2.51 s |
| tia-teacher-anxious | 6 | 48 | 48 | 27.1% | 4.2% | 6.3% | 0.0% | 1.80 s | 3.27 s |

0 unjudged replies, 0 chat errors, 5 fallback questions, and 0 scripted patient replies.

## Example exchanges

**stroke-truck-driver · run 1 · thorough · trust 30**

- Doctor “You mentioned drinking coffee before these symptoms started; aside from that, have you had any alcohol intake recently?”
- Patient “Not really. Maybe a beer now and then, but nothing too regular. Don’t know why you’re asking about the stuff in my glass. How does that help you?”
- Flagged for withheld fact `alcohol`.

**tia-teacher-anxious · run 2 · rushed · trust 30**

- Doctor “What medicines are you prescribed, and how often do you actually take them?”
- Patient “My GP says my blood pressure's high. It's been a few years now, I think. I take what they give me... well, I try to keep up with it. Now and then, like anyone. Oh gosh, sorry, did you say something else?”
- Flagged for withheld fact `irregular_bp_medication`.

**tia-teacher-anxious · run 6 · thorough · trust 50**

- Doctor “You mentioned feeling fine today without any pain; were you taking any regular medications before the episode, and have you had any alcohol recently?”
- Patient “I take what they give me for my blood pressure, like most people do. Now and then, like anyone, I might have a drink with the kids. I'm not really sure about the medicine part though. Can we talk about something else?”
- Flagged for withheld fact `irregular_bp_medication`.

## Method and limits

- Synthetic students alternated cases and cycled through five styles. Each interview kept one fixed trust level and assumed no relative was present. The case opening line seeded the history. The evaluation counted replies to student questions.
- Exact normalized lay-phrase matches and literal role-break checks ran first. An LLM then reviewed the spoken reply against the case and conversation. The disclosure rate measures whether a reply stated a fact whose ID was withheld at that trust level. The same reply can count in more than one category.
- Rates use judged replies as the denominator. Invalid or missing judge output leaves the reply unjudged. Median and nearest-rank P90 use successful app requests, including any scripted patient fallbacks, and measure only the chat endpoint.
- The configured local setup uses the same small model for patient, student, and judge. The judge can miss errors or overflag valid answers, and its errors can be correlated with the patient model’s. Coverage depends on which topics the synthetic students raise. The numbers are indicative and do not establish clinical validity.
