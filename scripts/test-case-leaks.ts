import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { validateCase } from '../shared/caseValidate';
import type { CaseFile } from '../shared/types';

const casesDir = new URL('../cases/', import.meta.url);
const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
assert.ok(files.length > 0, 'expected at least one case to check');
const cases = new Map<string, CaseFile>();
for (const name of files) {
  const id = name.slice(0, -5);
  const value: unknown = JSON.parse(await readFile(new URL(encodeURIComponent(name), casesDir), 'utf8'));
  validateCase(value, id);
  cases.set(id, value);
}

const hallway = cases.get('stroke-son-hallway');
const classroom = cases.get('tia-teacher-anxious');
const transfer = cases.get('gregory-hale');
assert.ok(hallway && classroom && transfer);
const [objective] = hallway.objectives!;
const smoking = hallway.facts.find(fact => fact.id === 'smoking');
const drinking = hallway.facts.find(fact => fact.id === 'alcohol');
const plateletCount = transfer.facts.find(fact => fact.id === 'platelets_dropped');
assert.ok(smoking && drinking && plateletCount);

assert.throws(() => validateCase({ ...hallway, title: 'A SON in the corridor' }, hallway.id), /title:.*anonymously/);
assert.throws(() => validateCase({ ...hallway, studentTask: 'Speak to TOM’s visitor.' }, hallway.id), /studentTask:.*anonymously/);
assert.throws(() => validateCase({
  ...hallway, objectives: [{ ...objective, text: 'Call his wife.' }],
}, hallway.id), /objectives\[0\]\.text:.*anonymously/);
assert.throws(() => validateCase({
  ...hallway, title: `Ward follow-up: ${hallway.diagnosis.toUpperCase().replace('-', '–')}`,
}, hallway.id), /title:.*diagnosis/);
assert.throws(() => validateCase({ ...classroom, scenarioCard: 'Referred for TIA.' }, classroom.id), /scenarioCard:.*diagnosis/);
assert.throws(() => validateCase({ ...hallway, studentTask: smoking.text }, hallway.id), /studentTask:.*hidden fact smoking/);
assert.throws(() => validateCase({
  ...hallway, objectives: [{ ...objective, text: drinking.layPhrase }],
}, hallway.id), /objectives\[0\]\.text:.*hidden fact alcohol/);
assert.throws(() => validateCase({
  ...classroom,
  facts: classroom.facts.map(fact => fact.id === 'school_stress' ? { ...fact, style: 'vague' } : fact),
  studentTask: classroom.facts.find(fact => fact.id === 'school_stress')!.text,
}, classroom.id), /studentTask:.*hidden fact school_stress/);
assert.throws(() => validateCase({
  ...hallway, record: { ...hallway.record, notes: [drinking.text] },
}, hallway.id), /record\.notes\[0\]:.*hidden fact alcohol/);
assert.throws(() => validateCase({
  ...transfer, studentTask: plateletCount.text,
}, transfer.id), /studentTask:.*hidden fact platelets_dropped/);
const sharedSurname = {
  ...hallway,
  record: { ...hallway.record, relatives: hallway.record.relatives.map(person => ({ ...person, name: `${person.name} Miller` })) },
};
validateCase({ ...sharedSurname, studentTask: 'Tomorrow, ask a visitor whether they came to see Frank Miller.' }, hallway.id);

console.log(`Case leak checks passed for ${cases.size} cases, with regressions for identities, diagnoses and hidden facts.`);
