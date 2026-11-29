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

const stress = classroom.facts.find(fact => fact.id === 'school_stress')!;
const chartPhrases = { text: 'Marked work-related stress', layPhrase: 'Work has been overwhelming lately' };
const disclosureVariants: Partial<typeof stress>[] = [
  { style: 'vague' },
  { style: 'direct', ladder: ['It has been busy.'] },
  { style: 'direct', disclose: { type: 'trust', min: 60 } },
  { style: 'direct', disclose: { type: 'relative_absent' } },
];
const chartEntries = [
  ['summary', 'Documented: MARKED WORK—RELATED STRESS.'],
  ['history', [chartPhrases.layPhrase]],
  ['notes', [chartPhrases.text]],
  ['medications', [chartPhrases.layPhrase]],
] as const;
for (const [field, entry] of chartEntries) {
  const record = { ...classroom.record, [field]: entry };
  const withFact = (overrides: Partial<typeof stress>) => ({
    ...classroom,
    record,
    facts: classroom.facts.map(fact => fact === stress
      ? { ...fact, ...chartPhrases, style: 'direct', disclose: { type: 'on_ask' }, ...overrides }
      : fact),
  });
  for (const variant of disclosureVariants) {
    assert.throws(() => validateCase(withFact(variant), classroom.id),
      new RegExp(`record\\.${field}(?:\\[0\\])?:.*hidden fact school_stress`));
  }
  validateCase(withFact({}), classroom.id);
}

for (const id of ['claire-donnelly', 'hannah-collins']) {
  const c = cases.get(id);
  assert.ok(c);
  for (const [line, factId] of [
    ['18 pack-year smoking history.', 'smoking'],
    ['Miscarriage at 12 weeks 3 years earlier.', 'miscarriage'],
    ['Past intravenous methamphetamine use stopped 13 years ago.', 'methamphetamine'],
    ['Gestational age was twelve weeks.', 'miscarriage'],
    ['Intravenous methamphetamine documented.', 'methamphetamine'],
  ]) {
    const history = [...c.record.history, line];
    assert.throws(() => validateCase({ ...c, record: { ...c.record, history } }, c.id),
      new RegExp(`record\\.history\\[${history.length - 1}\\]:.*hidden fact ${factId}`), `${id}: ${line}`);
  }
}

assert.throws(() => validateCase({
  ...transfer, record: { ...transfer.record, history: [...transfer.record.history, '40 pack-year smoking history.'] },
}, transfer.id), /record\.history\[\d+\]:.*hidden fact smoking/);
const oldTransferSummary = '56-year-old man transferred after acute ischemic stroke symptoms with subsequent severe thrombocytopenia, later confirmed to have severe ADAMTS13 deficiency consistent with TTP.';
assert.throws(() => validateCase({
  ...transfer, record: { ...transfer.record, summary: oldTransferSummary },
}, transfer.id), /record\.summary:.*diagnosis/);
for (const diagnosis of ['TTP', 'thrombotic thrombocytopenic purpura']) {
  const summary = `${transfer.record.summary} Later confirmed ${diagnosis}.`;
  assert.throws(() => validateCase({ ...transfer, record: { ...transfer.record, summary } }, transfer.id),
    /record\.summary:.*diagnosis/);
  assert.throws(() => validateCase({ ...transfer, record: { ...transfer.record, history: [diagnosis] } }, transfer.id),
    /record\.history\[0\]:.*diagnosis/);
}

assert.throws(() => validateCase({
  ...hallway, patient: { ...hallway.patient, avatar: { ...hallway.patient.avatar, body: 'F' } },
}, hallway.id), /patient\.avatar\.body:.*patient\.sex/);
const [linda, tom] = hallway.record.relatives;
for (const person of [hallway.patient, linda]) {
  for (const [overrides, error] of [
    [{ avatar: person.avatar }, /record\.relatives\[1\]\.avatar\.url:.*duplicate avatar URL/],
    [{ voice: person.voice }, /record\.relatives\[1\]\.voice:.*duplicate voice/],
  ] as const) {
    assert.throws(() => validateCase({
      ...hallway, record: { ...hallway.record, relatives: [linda, { ...tom, ...overrides }] },
    }, hallway.id), error);
  }
}

assert.throws(() => validateCase({
  ...transfer, studentTask: plateletCount.text,
}, transfer.id), /studentTask:.*hidden fact platelets_dropped/);
const sharedSurname = {
  ...hallway,
  record: { ...hallway.record, relatives: hallway.record.relatives.map(person => ({ ...person, name: `${person.name} Miller` })) },
};
validateCase({ ...sharedSurname, studentTask: 'Tomorrow, ask a visitor whether they came to see Frank Miller.' }, hallway.id);

console.log(`Case leak checks passed for ${cases.size} cases, with regressions for identities, diagnoses and hidden facts.`);
