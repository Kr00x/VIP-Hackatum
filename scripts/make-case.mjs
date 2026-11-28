#!/usr/bin/env node
// "Letter in, patient out": turns a doctor's letter / discharge summary into a VIP
// case file draft (facts, secrets, cues, two personalities, record) using an LLM.
//
//   node scripts/make-case.mjs letters/my-letter.txt --id migraine-aura
//
// Uses OPENAI_API_KEY + TEXT_MODEL (or TEXT_BASE_URL for an OpenAI-compatible server
// such as vLLM on the HM GPU). The result is validated and saved to cases/<id>.json
// with review_status "Draft" – a clinician should review it before use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../server/env.js';
import { checkCase } from './check-cases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
loadEnv(path.join(ROOT, '.env'));

const argv = process.argv.slice(2);
const letterPath = argv.find(a => !a.startsWith('--'));
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
if (!letterPath) {
  console.log('Usage: node scripts/make-case.mjs <letter.txt> [--id case-id] [--model name]');
  process.exit(1);
}
const letter = fs.readFileSync(letterPath, 'utf8');
const base = (process.env.TEXT_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const key = process.env.TEXT_API_KEY || process.env.OPENAI_API_KEY || '';
const model = opt('model', process.env.TEXT_MODEL || 'gpt-5.4-mini');

const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'cases/seizure-first.json'), 'utf8'));
// A compact example: a few facts of each kind + one persona with overrides trimmed
const exampleCompact = {
  ...example,
  facts: example.facts.filter(f => ['pc', 'witness', 'tongue', 'incontinence', 'meds', 'alcohol', 'fear_tumour', 'ideas'].includes(f.id)),
  personas: [{ ...example.personas[0] }, { ...example.personas[1], facts: Object.fromEntries(Object.entries(example.personas[1].facts).slice(0, 3)), record: undefined, exam: undefined, bad_news: undefined }]
};

const system = `You are the VIP case author. You convert a clinical letter into a JSON case file for a virtual training patient used by medical students to practise history-taking.

Rules:
- Output ONE JSON object with exactly the structure of the example (same keys and value types).
- "facts": 15–30 facts covering presenting complaint, history of presenting complaint, past medical history, medication (incl. adherence), allergies, family and social history, and ideas/concerns/expectations. Every fact must be supported by the letter or be a clinically plausible, NON-CONTRADICTING detail needed for a realistic history (mark such details by appending " (invented for realism)" to the label).
- "label" is the clinical fact in doctor language. "say" is what the patient says, in the first person, in plain lay English (never medical terms), 1–3 sentences.
- "disclose": "volunteer" (only the presenting complaint), "on_ask", or {"trust": N} with N between 45 and 75 for sensitive facts a real patient might hide or minimise (alcohol, drugs, medication non-adherence, embarrassing symptoms, fears, family or work worries). Sensitive facts need "guarded" (the evasive answer), a "cue" {behaviour: one of look_away|pause|shrug|quieter|fidget|teary|tense, description, reading} and a "thought" (inner voice, first person).
- Do not put a sensitive fact and a public fact on the same topic; give sensitive facts their own topic (add it to "topics").
- "keywords": 4–10 lowercase words/phrases a student might use when asking about that fact.
- "negatives": important things that did NOT happen (red flags), in plain sentences.
- "exam": only the actions smile, raise_arms, follow_finger, squeeze_hands, show_tongue, with findings consistent with the letter.
- "record": what the ward record would show (admission summary, findings/investigations, medication, allergies, relatives with whether information may be shared).
- "personas": two DIFFERENT personalities with the same medical story (same disease), different names/ages/jobs only if consistent with the letter; use per-persona "facts" overrides only where the story differs. Voices: one of alloy, ash, ballad, coral, echo, sage, shimmer, verse, marin, cedar. Avatars: "/avatars/gerd.glb" (male, middle-aged) or "/avatars/lena.glb" (female, young).
- Remove all real names, dates of birth, addresses and IDs from the letter – invent new names.
- "review_status": "Draft – generated from a letter, must be reviewed by a clinician".`;

const messages = [
  { role: 'system', content: system },
  { role: 'user', content: `EXAMPLE CASE (structure only – do not copy its medical content):\n${JSON.stringify(exampleCompact)}\n\nLETTER:\n${letter}` }
];

console.log(`Generating case from ${letterPath} with ${model} …`);
const r = await fetch(`${base}/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: JSON.stringify({ model, messages, response_format: { type: 'json_object' } })
});
const text = await r.text();
if (!r.ok) { console.error(`LLM error ${r.status}: ${text.slice(0, 400)}`); process.exit(1); }
let c;
try { c = JSON.parse(JSON.parse(text).choices[0].message.content); } catch (e) { console.error('Could not parse the model output as JSON', e.message); process.exit(1); }
c.id = opt('id', c.id || path.basename(letterPath).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-'));
c.review_status = 'Draft – generated from a letter, must be reviewed by a clinician';
const { errors, warnings } = checkCase(c);
const out = path.join(ROOT, 'cases', `${c.id}.json`);
fs.writeFileSync(out, JSON.stringify(c, null, 2));
console.log(`Saved ${path.relative(ROOT, out)} – ${c.facts?.length || 0} facts, ${c.personas?.length || 0} personas`);
for (const e of errors) console.log(`  error: ${e}`);
for (const w of warnings) console.log(`  warn:  ${w}`);
if (errors.length) console.log('Fix the errors above (or re-run) before using the case.');
