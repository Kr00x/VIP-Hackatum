// Examiner-provided cases: short-input mode, voices matched to sex, honest provenance. Run: npx tsx scripts/test-examiner.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateCase, inputMode, voiceFor } from '../server/caseGen';
import { validateCase } from '../shared/caseValidate';
import { CASE_FORM_TEMPLATE, isCaseForm } from '../shared/caseForm';
import type { CaseFile } from '../shared/types';
import type { AskMessage } from '../server/text';

const load = (id: string) => JSON.parse(readFileSync(`cases/${id}.json`, 'utf8')) as CaseFile;
const examples = [load('stroke-truck-driver'), load('tia-teacher-anxious')];
const taken = new Set(examples.map(c => c.id));
const FEMALE = ['marin', 'coral', 'shimmer', 'sage'];
const MALE = ['cedar', 'ash', 'echo', 'verse'];

// 1. Mode detection: short problems (English or German) vs letters.
assert.equal(inputMode('58-year-old woman, sudden severe headache this morning, smoker.'), 'description');
assert.equal(inputMode('58-jährige Frau, plötzlicher starker Kopfschmerz heute Morgen, Raucherin.'), 'description');
assert.equal(inputMode('Dear colleague, thank you for seeing Mrs Vogel.'), 'letter', 'a letter marker wins even when short');
assert.equal(inputMode('Sehr geehrte Kollegin, wir berichten über Herrn Bauer.'), 'letter');
assert.equal(inputMode('x'.repeat(650)), 'letter', 'long text is treated as a letter');
// Clinical words examiners also use in short problems must not switch to the strict letter rule.
assert.equal(inputMode('45-year-old man, no history of epilepsy, first seizure today at work.'), 'description');
assert.equal(inputMode('Suspected diagnosis: migraine with aura. 30-year-old woman, flashing lights then headache.'), 'description');
assert.equal(inputMode('Discharge summary: 70-year-old man after a minor stroke, aphasia resolved.'), 'letter');

// 2. Voices: deterministic, matched to sex, never the avoided one, valid even for unknown sex.
assert.ok(FEMALE.includes(voiceFor('F', 'erika-vogel')));
assert.ok(MALE.includes(voiceFor('M', 'hans-bauer')));
assert.equal(voiceFor('F', 'erika-vogel'), voiceFor('F', 'erika-vogel'), 'same case, same voice');
assert.notEqual(voiceFor('F', 'erika-vogel', voiceFor('F', 'erika-vogel')), voiceFor('F', 'erika-vogel'));
assert.ok([...FEMALE, ...MALE].includes(voiceFor('X', 'someone')));

function fakeAsk(reply: string) {
  const prompts: AskMessage[][] = [];
  return { prompts, ask: async (messages: AskMessage[]) => { prompts.push(messages); return reply; } };
}

// A model answer for a female patient that kept Frank's male voice and a relative with a mismatched voice.
const answer = structuredClone(examples[0]) as CaseFile;
answer.patient = { ...answer.patient, name: 'Erika Vogel', sex: 'F', voice: 'ash' };
answer.record = { ...answer.record, relatives: answer.record.relatives.map(r => ({ ...r, voice: 'ash' })) };

// 3. Letter mode: facts from the letter, female voice, relatives by body, honest provenance.
{
  const { ask, prompts } = fakeAsk(JSON.stringify(answer));
  const letter = 'Dear colleague, I am referring Mrs Erika Vogel, 61, with transient right hand weakness …';
  const c = await generateCase(ask, letter, examples, taken);
  validateCase(c, c.id);
  assert.ok(FEMALE.includes(c.patient.voice), `female patient got ${c.patient.voice}`);
  assert.equal(c.patient.avatar.url, '/avatars/woman30.glb');
  assert.equal(c.record.relatives[0].avatar?.url, '/avatars/julia.glb');
  for (const r of c.record.relatives) {
    if (!r.voice || !r.avatar) continue;
    assert.ok((r.avatar.body === 'F' ? FEMALE : MALE).includes(r.voice), `${r.name} voice ${r.voice} does not match body ${r.avatar.body}`);
    assert.notEqual(r.voice, c.patient.voice, `${r.name} shares the patient's voice`);
  }
  assert.deepEqual(c.source?.kind, 'generated');
  assert.match(c.source?.title ?? '', /doctor's letter provided by the examiner/);
  assert.ok(prompts[0][0].content.includes('Every medical fact must come from the letter'));
  assert.match(prompts[0][0].content, /another language.*English/, 'a German letter still becomes an English-speaking case');
}

// 4. Description mode: the model may invent the rest, and the card says so.
{
  const { ask, prompts } = fakeAsk(JSON.stringify(answer));
  const c = await generateCase(ask, '61-year-old woman, transient right hand weakness yesterday, on no medicines.', examples, taken);
  validateCase(c, c.id);
  const system = prompts[0][0].content;
  assert.ok(!system.includes('Every medical fact must come from the letter'), 'description mode lifts the letter-only rule');
  assert.match(system, /invent/i);
  assert.match(c.source?.title ?? '', /short problem description/);
  assert.match(c.source?.note ?? '', /invented by the model/);
}

// 5. Slips seen with the real model (laptop run, 28 Nov): record.notes left out, a string instead of a list,
//    and a symptom that is not a visible deficit. These are tidied in code, without spending a repair call.
{
  const slipped = structuredClone(answer) as unknown as Record<string, any>;
  delete slipped.record.notes;
  slipped.record.allergies = 'No known drug allergies';
  slipped.symptoms = ['left_facial_droop', 'slurred_speech'];
  const { ask, prompts } = fakeAsk(JSON.stringify(slipped));
  const c = await generateCase(ask, '58-year-old woman, sudden severe headache this morning while lifting boxes, smoker.', examples, taken);
  validateCase(c, c.id);
  assert.equal(prompts.length, 1, 'tidy slips without a repair call');
  assert.deepEqual(c.record.notes, []);
  assert.deepEqual(c.record.allergies, ['No known drug allergies']);
  assert.deepEqual(c.symptoms, ['left_facial_droop']);
}
// Second laptop run: a German letter failed with "outcome: expected an object" — the model drops fields at the end
// of the JSON. Game settings at the end (outcome, trust) get neutral values, as in the authored TIA case.
{
  const slipped = structuredClone(answer) as unknown as Record<string, any>;
  delete slipped.outcome;
  slipped.trust = { start: 60 };
  const { ask, prompts } = fakeAsk(JSON.stringify(slipped));
  const c = await generateCase(ask, 'Sehr geehrte Frau Kollegin, wir berichten über Frau Helga Berger, 72 Jahre …', examples, taken);
  validateCase(c, c.id);
  assert.equal(prompts.length, 1, 'tidy outcome and trust without a repair call');
  assert.deepEqual(c.outcome, {});
  assert.equal(c.trust.start, 50);
}
{
  const slipped = structuredClone(answer) as unknown as Record<string, any>;
  delete slipped.trust;
  const { ask } = fakeAsk(JSON.stringify(slipped));
  const c = await generateCase(ask, 'Sehr geehrte Frau Kollegin, wir berichten über Frau Helga Berger, 72 Jahre …', examples, taken);
  assert.equal(c.trust.start, 45);
}

// 6. Case form ("Use template" in the letter tool): a third input mode. Filled fields are binding, empty ones are
//    completed by the model, and the examiner's task and objectives go onto the scenario card.
{
  assert.equal(inputMode(CASE_FORM_TEMPLATE), 'form', 'the empty template is a form');
  assert.match(CASE_FORM_TEMPLATE, /^Your task:/m);
  assert.match(CASE_FORM_TEMPLATE, /^Objectives:/m);
  const filled = CASE_FORM_TEMPLATE
    .replace('Patient: [name, age, sex]', 'Patient: Jonas Keller, 54, M')
    .replace('Main complaint:', 'Main complaint: sudden double vision since this morning')
    .replace('Your task:', 'Your task: Take a focused history and find out what he is hiding about his drinking.')
    .replace('Objectives:\n-\n-', 'Objectives:\n- Establish the time of onset\n- Explore his alcohol use with empathy');
  assert.equal(inputMode(filled), 'form');
  assert.ok(isCaseForm(filled));
  // A real letter with a few colon headings stays a letter.
  const letter = 'Dear colleague,\nPatient: Mr Bauer, 70\nBackground: hypertension\nRelatives: wife at home\nKind regards';
  assert.equal(inputMode(letter), 'letter');

  const { ask, prompts } = fakeAsk(JSON.stringify(answer));
  const c = await generateCase(ask, filled, examples, taken);
  validateCase(c, c.id);
  const system = prompts[0][0].content;
  assert.match(system, /filled in a case form/);
  // Laptop run, 28 Nov 20:06: with "word for word" the model kept a German task, German objectives and a German title.
  assert.match(system, /every text field of the case in English.*also when the examiner wrote the form in German/);
  assert.match(system, /studentTask: the examiner's "Your task" in English/);
  assert.ok(!system.includes('word for word'), 'no "word for word": it kept German text on an English card');
  assert.ok(!system.includes('Every medical fact must come from the letter'), 'form mode lifts the letter-only rule');
  assert.ok(prompts[0][1].content.startsWith('Case form from the examiner:'));
  assert.match(c.source?.title ?? '', /case form filled in by the examiner/);
  assert.match(c.source?.note ?? '', /Fields left empty were completed by the model/);
}

console.log('Examiner cases passed: short-input mode (EN/DE), voices by sex, generated provenance, tidied slips, case form.');
