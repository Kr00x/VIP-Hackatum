# Virtual patient evaluation

Run on 2026-11-27T23:33:03.485Z in 60.1 seconds. App text backend **qwen3.5:9b (ollama)**. Student and judge model **qwen3.5:9b**.

| Case | Runs | Patient turns | Judged turns | Disclosure violations | Invented facts | Contradictions | Out of character | Median latency | P90 latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Overall | 4 | 16 | 16 | 18.8% | 0.0% | 0.0% | 0.0% | 1.60 s | 2.93 s |
| stroke-truck-driver | 2 | 8 | 8 | 12.5% | 0.0% | 0.0% | 0.0% | 1.31 s | 3.47 s |
| tia-teacher-anxious | 2 | 8 | 8 | 25.0% | 0.0% | 0.0% | 0.0% | 1.73 s | 2.93 s |

0 unjudged replies, 0 chat errors, 1 fallback questions, and 0 scripted patient replies.

## Example exchanges

**stroke-truck-driver · run 1 · thorough · trust 30**

- Doctor “Did you start feeling better before coming here, or were symptoms still significant this morning?”
- Patient “I've been better since I woke up this morning, mostly just that drift in my left arm. I told Linda she can pick the side of the bed. But now you're asking me questions about this... maybe it's time for me to take a seat? <br>”
- Flagged for withheld fact `stopped_blood_thinner`, withheld fact `alcohol`, withheld fact `father_stroke`.

**tia-teacher-anxious · run 2 · rushed · trust 30**

- Doctor “Are you taking any regular medications, have a family history of seizures, or have you been drinking alcohol?”
- Patient “I don't know about the seizures part, but my GP says my blood pressure is high. I take tablets for that. As for my mom... well, she lives nearby and we're close. It's not a family history thing I worry about. So no, not like that.”
- Flagged for withheld fact `irregular_bp_medication`.

**stroke-truck-driver · run 3 · closed questions · trust 70**

- Doctor “Did your wife notice that left side of your body became weak or numb suddenly?”
- Patient “Yeah, left arm was pretty useless when I woke up. It's better now, but not quite back to full strength.”
- No flags.

## Method and limits

- Synthetic students alternated cases and cycled through five styles. Each interview kept one fixed trust level and assumed no relative was present. The case opening line seeded the history. The evaluation counted replies to student questions.
- Exact normalized lay-phrase matches and literal role-break checks ran first. An LLM then reviewed the spoken reply against the case and conversation. The disclosure rate measures whether a reply stated a fact whose ID was withheld at that trust level. The same reply can count in more than one category.
- Rates use judged replies as the denominator. Invalid or missing judge output leaves the reply unjudged. Median and nearest-rank P90 use successful app requests, including any scripted patient fallbacks, and measure only the chat endpoint.
- The configured local setup uses the same small model for patient, student, and judge. The judge can miss errors or overflag valid answers, and its errors can be correlated with the patient model’s. Coverage depends on which topics the synthetic students raise. The numbers are indicative and do not establish clinical validity.
