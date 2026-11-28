# Contracts: case file, tools, events, report

## Case file (`cases/<id>.json`)

```jsonc
{
  "id": "seizure-first",                 // lowercase, file name
  "title": "First seizure – \"just a funny turn\"",
  "specialty": "neurology",
  "review_status": "Draft – …",          // must be checked by a clinician
  "scenario_card": { "title": "…", "text": "shown at the start", "task": "Take a focused history." },
  "diagnosis_hidden": "for the report / teachers",
  "topics": { "alcohol": "how much alcohol they drink", … },   // every fact.topic must be listed
  "negatives": ["No fever …", …],          // red flags that did NOT happen (prevents invention)
  "facts": [
    {
      "id": "alcohol", "topic": "alcohol", "category": "Social history", "key": true,
      "label": "clinical fact (doctor language, for the report)",
      "say": "what the patient says – first person, lay English",
      "disclose": "volunteer" | "on_ask" | { "trust": 70 },     // gated = secret until trust ≥ N
      "guarded": "evasive answer when trust is too low",          // gated facts only
      "cue": { "behaviour": "look_away|pause|shrug|quieter|fidget|teary|tense",
               "description": "what the student can see", "reading": "how to respond (feedback)" },
      "thought": "inner voice when holding back (training mode)",
      "keywords": ["alcohol", "drink", "beer"]                    // offline patient + coverage heuristics
    }
  ],
  "exam": { "smile": { "finding": "left lower facial droop", "say": "Like this?" }, … },
  "record": { "admission": "…", "findings": [], "medication": [], "allergies": "…",
              "relatives": [{ "name", "relation", "relationship", "authorized": true|false, "notes" }], "notes": [] },
  "bad_news": { "severe": true, "news": "…", "freeze_question": { "question", "options": [], "correct": 0, "explanation" } },
  "personas": [
    {
      "id": "gerd", "name": "Gerd Becker", "age": 56, "sex": "M", "tagline": "…",
      "avatar": { "url": "/avatars/gerd.glb", "body": "M" },
      "voice": "cedar",                    // Realtime voice: alloy ash ballad coral echo sage shimmer verse marin cedar
      "trust_start": 35,
      "vars": { "witness": "Anke, my wife," },          // {witness} in "say" texts
      "personality": "…", "speech_style": "…", "voice_style": "…", "hidden_notes": "…",
      "facts": { "<fact id>": { partial override or new fact } },   // same disease, different person
      "record": { … }, "exam": { … }, "bad_news": { … }               // optional overrides
    }
  ]
}
```

Rules (checked by `npm run check`):
* Every gated fact needs `guarded`, and should have a `cue`.
* Don't mix gated and public facts on one topic.
* Secrets must never appear in the prompt.

## Tools the patient model can call

| Tool | Arguments | Effect |
|---|---|---|
| `recall` | `topic` (enum of gated topics), `doctor_words` | Engine returns `share` / `guarded` / `partial` + what to say. Guarded → cue animation + inner voice |
| `perform_exam` | `action`: smile, raise_arms, follow_finger, squeeze_hands, show_tongue | Avatar animation (finding from the case), what to say |
| `set_mood` | `mood`: neutral, happy, sad, fear, angry | Avatar mood for 8 s |
| `bad_news_received` | `reaction`: shock, denial, anger, sadness, silence, relief | Mood + freeze-frame question (training, once) |

Mapping to the original plan: `show_cue` and `think` are not separate tools. The engine triggers them deterministically from `recall`, so there are no extra model calls and no latency. `limp_to_chair` and `leave_room` are not implemented yet.

## Engine API (shared/engine.js)

```js
const e = new PatientEngine(caseJson, personaId, { mode: 'training' | 'test' });
e.systemPrompt({ channel }) / e.realtimeTools() / e.chatTools() / e.realtimeSessionConfig({ model })
e.handleToolCall(name, args)        → { output /* to the model */, effects /* to the app */ }
e.studentSaid(text, { interrupted }) / e.patientSaid(text) / e.setPatientSpeaking(bool)
e.setPosition('door' | 'bedside_standing' | 'bedside_seated')
e.setSignal(name, bool) / e.nonverbalEvent('smile' | 'nod')
e.tick(dtMs); e.takeNotes()         → [{ text: '[SITUATION] …', respond }]
e.hints() / e.snapshot() / e.end() / e.toJSON()
```

Effects: `{type:'cue', behaviour, description, reading}`, `{type:'thought', text}`, `{type:'revealed', factId, label}`, `{type:'exam', action, finding}`, `{type:'mood', mood}`, `{type:'bad_news', reaction}`, `{type:'freeze', question}`.

## Report (shared/report.js)

`buildReport(caseJson, engine.toJSON(), { llmCovered })` returns:
* `score` (total + history / communication / nonverbal / cues)
* `facts[]` with status `covered | shared | guarded | missed`
* `cues[]`, `communication`, `nonverbal`, `talk`, `trust.history`
* `feedback[]` (good / improve), `transcript`
