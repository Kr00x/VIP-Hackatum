import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import stroke from '../cases/stroke-truck-driver.json';
import tia from '../cases/tia-teacher-anxious.json';
import type { CaseFile } from '../shared/types';

// JSON imports widen string literals. The runtime checks enforce the literal values.
type JsonShape<T> = T extends string
  ? string
  : T extends object
    ? { [K in keyof T]: JsonShape<T[K]> }
    : T;

const cases = {
  'stroke-truck-driver': stroke,
  'tia-teacher-anxious': tia,
} satisfies Record<string, JsonShape<CaseFile>>;

const publicDir = realpathSync(fileURLToPath(new URL('../web/public/', import.meta.url)));
const deficits = [
  'none', 'left_facial_droop', 'right_facial_droop', 'left_arm_drift',
  'right_arm_drift', 'gaze_palsy', 'limp', 'tremor',
] as const;
const requiredExams = ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands', 'walk'] as const;

function check(condition: unknown, path: string, expectation: string): asserts condition {
  if (!condition) throw new Error(`${path}: ${expectation}`);
}

function object(value: unknown, path: string): Record<string, unknown> {
  check(typeof value === 'object' && value !== null && !Array.isArray(value), path, 'expected an object');
  return value as Record<string, unknown>;
}

function array(value: unknown, path: string): unknown[] {
  check(Array.isArray(value), path, 'expected an array');
  return value;
}

function nonemptyString(value: unknown, path: string): asserts value is string {
  check(typeof value === 'string' && value.trim().length > 0, path, 'expected a nonempty string');
}

function strings(value: Record<string, unknown>, path: string, ...keys: string[]): void {
  for (const key of keys) nonemptyString(value[key], `${path}.${key}`);
}

function oneOf(value: unknown, path: string, choices: readonly string[]): asserts value is string {
  check(typeof value === 'string' && choices.includes(value), path, `expected one of ${choices.join(', ')}`);
}

function numberInRange(value: unknown, path: string, min: number, max: number): void {
  check(typeof value === 'number' && value >= min && value <= max, path, `expected a number from ${min} to ${max}`);
}

function boolean(value: unknown, path: string): void {
  check(typeof value === 'boolean', path, 'expected a boolean');
}

function checkAvatar(url: unknown): void {
  const path = 'patient.avatar.url';
  nonemptyString(url, path);
  check(/^\/avatars\/(?:[\w.-]+\/)*[\w.-]+$/.test(url), path, 'expected a local URL under /avatars/');
  check(!url.split('/').some(segment => segment === '.' || segment === '..'), path, 'expected a direct asset path');
  const file = resolve(publicDir, `.${url}`);
  check(statSync(file, { throwIfNoEntry: false })?.isFile(), path, `asset does not exist: ${url}`);
  const localPath = relative(publicDir, realpathSync(file));
  check(localPath !== '..' && !localPath.startsWith(`..${sep}`) && !isAbsolute(localPath), path, 'asset must be under web/public');
}

function validateCase(value: unknown, id: string): asserts value is CaseFile {
  const caseFile = object(value, 'case');
  check(caseFile.id === id, 'id', `expected ${id} to match the filename`);
  strings(caseFile, 'case', 'title', 'scenarioCard', 'studentTask', 'diagnosis', 'openingLine');
  oneOf(caseFile.specialty, 'specialty', ['neurology']);
  oneOf(caseFile.setting, 'setting', ['desk', 'bed']);

  const patient = object(caseFile.patient, 'patient');
  strings(patient, 'patient', 'name', 'occupation', 'personality', 'speechStyle', 'voice');
  check(typeof patient.age === 'number' && Number.isFinite(patient.age) && patient.age > 0, 'patient.age', 'expected a positive age');
  oneOf(patient.sex, 'patient.sex', ['M', 'F']);
  oneOf(patient.baselineMood, 'patient.baselineMood', ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep']);
  const avatar = object(patient.avatar, 'patient.avatar');
  oneOf(avatar.body, 'patient.avatar.body', ['M', 'F']);
  checkAvatar(avatar.url);

  const facts = array(caseFile.facts, 'facts');
  numberInRange(facts.length, 'facts.length', 8, 12);
  const factIds = new Set<string>();
  facts.forEach((entry, index) => {
    const path = `facts[${index}]`;
    const fact = object(entry, path);
    nonemptyString(fact.id, `${path}.id`);
    check(!factIds.has(fact.id), `${path}.id`, `duplicate fact id ${fact.id}`);
    factIds.add(fact.id);
    strings(fact, path, 'text', 'layPhrase');
    oneOf(fact.category, `${path}.category`, ['complaint', 'history', 'medication', 'social', 'family', 'concern', 'exam']);
    const disclose = object(fact.disclose, `${path}.disclose`);
    oneOf(disclose.type, `${path}.disclose.type`, ['on_ask', 'trust', 'relative_absent']);
    if (disclose.type === 'trust') numberInRange(disclose.min, `${path}.disclose.min`, 0, 100);
    if (fact.critical !== undefined) boolean(fact.critical, `${path}.critical`);
  });

  const cues = array(caseFile.cues, 'cues');
  numberInRange(cues.length, 'cues.length', 2, 3);
  cues.forEach((entry, index) => {
    const path = `cues[${index}]`;
    const cue = object(entry, path);
    strings(cue, path, 'id', 'triggerTopic', 'correctReading');
    nonemptyString(cue.factId, `${path}.factId`);
    check(factIds.has(cue.factId), `${path}.factId`, `unknown fact id ${cue.factId}`);
    oneOf(cue.cue, `${path}.cue`, ['looks_away', 'hesitates', 'quiet_voice', 'rubs_arm', 'fidgets', 'tears_up', 'sighs']);
  });

  const examTests = new Set<string>();
  array(caseFile.exam, 'exam').forEach((entry, index) => {
    const path = `exam[${index}]`;
    const exam = object(entry, path);
    oneOf(exam.test, `${path}.test`, [...requiredExams, 'show_teeth']);
    check(!examTests.has(exam.test), `${path}.test`, `duplicate exam test ${exam.test}`);
    examTests.add(exam.test);
    nonemptyString(exam.finding, `${path}.finding`);
    oneOf(exam.deficit, `${path}.deficit`, deficits);
  });
  for (const test of requiredExams) check(examTests.has(test), 'exam', `missing finding for ${test}`);
  array(caseFile.symptoms, 'symptoms').forEach((symptom, index) => oneOf(symptom, `symptoms[${index}]`, deficits));

  const badNews = object(caseFile.badNews, 'badNews');
  boolean(badNews.severe, 'badNews.severe');
  strings(badNews, 'badNews', 'news', 'question', 'explanation');
  oneOf(badNews.reaction, 'badNews.reaction', ['shock', 'denial', 'anger', 'silence']);
  const options = array(badNews.options, 'badNews.options');
  options.forEach((option, index) => nonemptyString(option, `badNews.options[${index}]`));
  const correctIndex = badNews.correctIndex;
  check(typeof correctIndex === 'number' && Number.isInteger(correctIndex) && correctIndex >= 0 && correctIndex < options.length,
    'badNews.correctIndex', 'expected a valid option index');

  const record = object(caseFile.record, 'record');
  nonemptyString(record.summary, 'record.summary');
  for (const key of ['history', 'medications', 'allergies', 'notes']) {
    array(record[key], `record.${key}`).forEach((entry, index) => nonemptyString(entry, `record.${key}[${index}]`));
  }
  array(record.relatives, 'record.relatives').forEach((entry, index) => {
    const path = `record.relatives[${index}]`;
    const relative = object(entry, path);
    strings(relative, path, 'name', 'relation', 'relationship');
    boolean(relative.authorized, `${path}.authorized`);
    if (relative.notes !== undefined) nonemptyString(relative.notes, `${path}.notes`);
  });

  const outcome = object(caseFile.outcome, 'outcome');
  if (outcome.leavesIfTrustBelow !== undefined) numberInRange(outcome.leavesIfTrustBelow, 'outcome.leavesIfTrustBelow', 0, 100);
  if (outcome.leavesRegardless !== undefined) boolean(outcome.leavesRegardless, 'outcome.leavesRegardless');
  if (outcome.note !== undefined) nonemptyString(outcome.note, 'outcome.note');
  const trust = object(caseFile.trust, 'trust');
  numberInRange(trust.start, 'trust.start', 45, 50);
}

for (const [id, caseFile] of Object.entries(cases)) {
  try {
    validateCase(caseFile, id);
    console.log(`OK ${id}`);
  } catch (error) {
    console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
