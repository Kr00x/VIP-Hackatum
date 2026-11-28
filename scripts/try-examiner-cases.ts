// Before the judging: run three examiner-style inputs through the REAL text model and check each becomes a valid patient.
// Uses the same .env settings as the server (OPENAI_API_KEY, or TEXT_BASE_URL/TEXT_API_KEY/TEXT_MODEL). Writes no files.
// Run: npx tsx scripts/try-examiner-cases.ts
import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import { generateCase, inputMode } from '../server/caseGen';
import { createTextBackend } from '../server/text';
import type { CaseFile } from '../shared/types';

const inputs: { label: string; text: string }[] = [
  {
    label: 'Full letter (English)',
    text: `Dear colleague,

Thank you for seeing Mr Peter Lange, 67, retired bus driver, whom we discharged today after a 3-day admission.
Diagnosis: Right MCA territory ischaemic stroke (NIHSS 4 on admission, 1 at discharge).
History: Woke on 25/11 with left-sided facial droop and weakness of the left arm; last known well 23:00 the evening before.
Background: hypertension for 12 years, type 2 diabetes (metformin), ex-smoker (30 pack-years, stopped 2019).
Medication on discharge: clopidogrel 75 mg, atorvastatin 80 mg, ramipril 5 mg, metformin 1 g twice daily.
Social: lives with his wife Ingrid, drinks "a few beers" most evenings, still drives his own car.
He was reluctant to discuss alcohol and became tearful when we mentioned driving restrictions; his brother died of a stroke at 70.
Please review blood pressure and adherence in 4 weeks.

Kind regards,
Dr A. Schmidt, Stroke Unit`,
  },
  { label: 'Two-line problem', text: '58-year-old woman, sudden severe headache this morning while lifting boxes, smoker, worried it is something serious.' },
  {
    label: 'German letter',
    text: `Sehr geehrte Frau Kollegin,

wir berichten über Frau Helga Berger, 72 Jahre, die sich mit seit drei Tagen bestehender Wortfindungsstörung und
Schwäche der rechten Hand vorstellte. Diagnose: Transitorische ischämische Attacke, DD kleiner Infarkt links.
Vorerkrankungen: Vorhofflimmern (Apixaban, laut Tochter unregelmäßig eingenommen), arterielle Hypertonie.
Sozial: verwitwet, lebt allein, die Tochter kommt zweimal pro Woche. Patientin wirkt ängstlich und spielt Symptome herunter.
Befund: leichte Feinmotorikstörung rechts, sonst unauffällig.

Mit freundlichen Grüßen
Dr. M. Weber`,
  },
  {
    // "Use template" case form, filled in partly and in German: filled fields bind, [hints] and empty fields are completed.
    label: 'Case form (German entries)',
    text: `Patient: Jonas Keller, 54, M
Setting: ward bed
Main complaint: Seit heute Morgen Doppelbilder und unsicherer Gang
Story so far: [when it started, what happened since]
Diagnosis (hidden from the student): Hirnstamminfarkt links
Background: Bluthochdruck, raucht 20 Zigaretten am Tag
Social and family: Lkw-Fahrer, verheiratet, zwei Kinder
Personality: [how they talk, what they worry about]
Only tells you once trust is built: trinkt jeden Abend 4-5 Bier
Relatives:
Examination findings: [face, arms, eyes, grip, walking]
Bad news to break (optional):
Your task: Erheben Sie eine fokussierte Anamnese und finden Sie heraus, was er über seinen Alkoholkonsum verschweigt.
Objectives:
- Den Beginn der Symptome genau klären
- Den Alkoholkonsum empathisch ansprechen`,
  },
];

const key = process.env.OPENAI_API_KEY?.trim();
const baseUrl = process.env.TEXT_BASE_URL?.trim();
if (!key && !baseUrl) {
  console.error('No text model configured. Put OPENAI_API_KEY (or TEXT_BASE_URL / TEXT_API_KEY / TEXT_MODEL) into .env, then run again.');
  process.exit(1);
}
const backend = createTextBackend({
  baseUrl: baseUrl || 'https://api.openai.com/v1',
  key: process.env.TEXT_API_KEY?.trim(),
  model: process.env.TEXT_MODEL?.trim() || process.env.OPENAI_TEXT_MODEL?.trim() || 'gpt-5.4-mini',
});

const casesDir = new URL('../cases/', import.meta.url);
const examples: CaseFile[] = [];
for (const name of (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort()) {
  examples.push(JSON.parse(await readFile(new URL(name, casesDir), 'utf8')) as CaseFile);
}
const taken = new Set(examples.map(c => c.id));

console.log(`Model: ${backend.label}\n`);
let failed = 0;
for (const { label, text } of inputs) {
  const started = Date.now();
  try {
    const c = await generateCase(backend.ask, text, examples, taken); // validated inside; nothing is written
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const hidden = c.facts.filter(f => f.disclose.type !== 'on_ask').length;
    console.log(`OK   ${label} (${inputMode(text)} mode) in ${seconds} s`);
    console.log(`     ${c.patient.name}, ${c.patient.age}, ${c.patient.sex}, voice ${c.patient.voice} · ${c.facts.length} facts (${hidden} withheld) · ${c.title}`);
    console.log(`     Card: Generated from ${c.source?.title}. ${c.source?.note ?? ''}`);
    if (inputMode(text) === 'form') {
      // Check by eye: the examiner's task and objectives (translated), and no template [hints] left in the case.
      console.log(`     Task: ${c.studentTask}`);
      for (const objective of c.objectives ?? []) console.log(`     Objective: ${objective.text}`);
      const leaked = /\[(?:name, age, sex|when it started|how they talk|face, arms)/.test(JSON.stringify(c));
      console.log(`     Objectives: ${c.objectives?.length ?? 0} (form had 2) · template hints left in the case: ${leaked ? 'YES' : 'no'}`);
    }
  } catch (error) {
    failed++;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`FAIL ${label} after ${seconds} s: ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed ? `\n${failed} of ${inputs.length} failed.` : `\nAll ${inputs.length} inputs became valid patients.`);
process.exit(failed ? 1 : 0);
