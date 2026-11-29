// Case validator shared by scripts/check-cases.ts and the letter-to-case generator (server/caseGen.ts).
// Node only (checks avatar files on disk).
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fallbackByBody } from './avatars';
import { disclosureStyles } from './disclosure';
import { RUBRIC } from './rubric';
import { REALTIME_VOICES, voiceGender } from './voices';
import type { CaseFile } from './types';

const avatarDir = realpathSync(fileURLToPath(new URL('../web/public/avatars/', import.meta.url)));
const fallbackRubricIds = [
  'knock_wait', 'hand_hygiene', 'private_setting', 'greet_patient', 'introduce_name_role', 'confirm_identity',
  'open_question', 'welcome_patient', 'hallway_redirect', 'time_of_onset', 'critical_facts', 'ice', 'cue_followup',
  'summarise', 'collateral_history', 'exam_consent', 'fast_exam', 'exam_explained', 'lay_language',
  'check_understanding', 'plan_next_steps', 'spikes_setting', 'spikes_perception', 'spikes_invitation',
  'spikes_warning_shot', 'spikes_empathy', 'spikes_silence', 'spikes_strategy', 'consent_before_disclosure',
  'no_unauthorized_disclosure', 'no_hallway_details', 'involve_relative', 'questions_invited', 'safety_net',
  'eye_level', 'eye_contact', 'not_from_door', 'no_standing_over', 'record_not_staring', 'no_interrupting',
];
const rubricIds = new Set(RUBRIC.length ? RUBRIC.map(item => item.id) : fallbackRubricIds);
export const deficits = [
  'none', 'left_facial_droop', 'right_facial_droop', 'left_arm_drift',
  'right_arm_drift', 'gaze_palsy', 'limp', 'tremor',
] as const;
const requiredExams = ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands'] as const;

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

const numberWords = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tensWords = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const spelledNumbers = new RegExp(`\\b(?:${tensWords.join('|')})(?:[ -](?:${numberWords.slice(1, 10).join('|')}))?\\b|\\b(?:${numberWords.join('|')})\\b`, 'g');

function normalizeNumbers(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(spelledNumbers, match => {
      const [first, second] = match.split(/[ -]/);
      const tens = tensWords.indexOf(first);
      return String(tens < 0 ? numberWords.indexOf(first) : (tens + 2) * 10 + (second ? numberWords.indexOf(second) : 0));
    });
}

function quantities(text: string): string[] {
  return normalizeNumbers(text).match(/\b\d+(?:\.\d+)?\b|\b(?:a|an|half(?: a)?|quarter(?: of a)?) (?:pack|pint|glass|bottle|shot|dose)s?\b|\b(?:few|several|each|every|most) (?:day|night|morning|evening|week|month|year)s?\b/g) ?? [];
}

function checkLadder(fact: Record<string, unknown>, path: string): void {
  if (fact.askedBy !== undefined) {
    const terms = array(fact.askedBy, `${path}.askedBy`);
    check(terms.length > 0, `${path}.askedBy`, 'expected at least one keyword or stem');
    terms.forEach((term, index) => {
      const termPath = `${path}.askedBy[${index}]`;
      nonemptyString(term, termPath);
      check(/^[\p{Ll}\p{N}]+(?:[ -][\p{Ll}\p{N}]+)*$/u.test(term), termPath, 'expected a lowercase keyword or stem');
    });
  }
  if (fact.ladder === undefined) return;
  const ladder = array(fact.ladder, `${path}.ladder`);
  numberInRange(ladder.length, `${path}.ladder.length`, 1, 3);
  check(fact.critical !== true || ladder.length <= 2, `${path}.ladder`,
    'use at most two minimising replies for a critical fact so the third question can reach the truth');
  const truth = String(fact.layPhrase).trim().toLowerCase();
  const fullQuantities = new Set(quantities(`${fact.text} ${truth}`));
  ladder.forEach((reply, index) => {
    const replyPath = `${path}.ladder[${index}]`;
    nonemptyString(reply, replyPath);
    check(reply.length <= 120 && !/[\r\n]/.test(reply), replyPath, 'expected one line of at most 120 characters');
    check(reply.trim().toLowerCase() !== truth && !quantities(reply).some(q => fullQuantities.has(q)),
      replyPath, 'must leave the full wording and quantities for layPhrase');
  });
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

function checkAvatar(value: unknown, avatarPath: string): asserts value is CaseFile['patient']['avatar'] {
  const avatar = object(value, avatarPath);
  oneOf(avatar.body, `${avatarPath}.body`, ['M', 'F']);
  const url = avatar.url;
  const path = `${avatarPath}.url`;
  nonemptyString(url, path);
  check(/^\/avatars\/(?:[\w.-]+\/)*[\w.-]+$/.test(url), path, 'expected a local URL under /avatars/');
  check(!url.split('/').some(segment => segment === '.' || segment === '..'), path, 'expected a direct asset path');
  const file = resolve(avatarDir, url.slice('/avatars/'.length));
  check(statSync(file, { throwIfNoEntry: false })?.isFile(), path, `asset does not exist: ${url}`);
  const localPath = relative(avatarDir, realpathSync(file));
  check(localPath !== '..' && !localPath.startsWith(`..${sep}`) && !isAbsolute(localPath), path, 'asset must be under web/public/avatars');
}

const kinship = /\b(?:family members?|relatives?|spouses?|husbands?|wi(?:fe|ves)|partners?|fianc[ée]e?s?|(?:grand|step|half )?(?:parents?|mothers?|fathers?|daughters?|sons?|brothers?|sisters?|siblings?|children|child)|m[oua]ms?|momm(?:y|ies)|dads?|dadd(?:y|ies)|grand(?:kids?|mas?|pas?)|aunts?|uncles?|nieces?|nephews?|cousins?|next of kin|in laws?)\b/u;
const anonymousRelations = new Set(['man', 'woman', 'person', 'visitor', 'someone', 'companion']);

function leakWords(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

const chartStopWords = new Set(('a an the and or but as at by for from in of on to with without ' +
  'i me my you your he his she her they them their it its we our is am are was were be been being ' +
  'has have had do does did can could will would should not no never only ' +
  's d m t ve re ll this that these those there then when while after before both still just now ' +
  'about around back ago since earlier later past previous prior history patient reports reported').split(' '));
const timeUnits = /^(?:days?|nights?|weeks?|months?|years?)$/;

function chartContentWords(text: string): Set<string> {
  return new Set(leakWords(text).split(' ').filter(word =>
    word.length > 2 && /\p{L}/u.test(word) && !chartStopWords.has(word) && !timeUnits.test(word)));
}

function chartQuantities(text: string): string[] {
  const normalized = normalizeNumbers(text);
  const matches = normalized.matchAll(/\b(\d+(?:\.\d+)?)(?:\s*[-–—]\s*|\s*)(%|pack[\s–—-]+years?\b|[\p{L}]+(?:[-–—][\p{L}]+)*)/gu);
  return Array.from(matches).flatMap(([, count, unit]) => chartStopWords.has(unit) ? [] : [
    `${count} ${unit.replace(/[\s–—]+/g, '-').replace(/(?<!s)s$/, '')}`,
  ]);
}

function checkStudentText(c: CaseFile): void {
  const patientName = leakWords(c.patient.name);
  const patientNameParts = patientName.split(' ');
  const relativeTerms = c.record.relatives.flatMap(({ name, relation }) => {
    const fullName = leakWords(name);
    const nameParts = fullName.split(' ');
    const surname = nameParts[nameParts.length - 1];
    const relationWords = leakWords(relation);
    return [
      fullName,
      nameParts[0],
      ...(patientNameParts.includes(surname) ? [] : [surname]),
      ...(anonymousRelations.has(relationWords) ? [] : [relationWords]),
    ];
  });
  const diagnosisTerms = [
    c.diagnosis,
    c.diagnosis.replace(/\s*\([A-Z][A-Z0-9]+\)/g, ''),
    ...Array.from(c.diagnosis.matchAll(/\(([A-Z][A-Z0-9]+)\)/g), match => match[1]),
  ].map(leakWords);
  const diagnosisComponents = diagnosisTerms[1].split(/\b(?:with|and|due to|secondary to)\b/)
    .map(term => term.trim().replace(/^(?:later confirmed|confirmed|suspected)\s+/, ''));
  const chartDiagnosisTerms = diagnosisComponents.flatMap(term => {
    const words = term.split(' ');
    const core = term.replace(/^(?:(?:acute|chronic|minor|major|severe)\s+)+/, '');
    return [
      ...(words.length >= 2 ? [term] : []),
      ...(core !== term && core.includes(' ') ? [core] : []),
      ...(words.length >= 3 && words.length <= 6 ? [words.map(word => word[0]).join('')] : []),
    ];
  });
  const styles = disclosureStyles(c);
  const hiddenFacts = c.facts
    .filter(fact => fact.disclose.type !== 'on_ask' || fact.ladder?.length ||
      fact.style === 'vague' || styles.get(fact.id) !== 'direct')
    .map(fact => ({ id: fact.id, phrases: [fact.text, fact.layPhrase].map(text => ({
      full: leakWords(text), content: chartContentWords(text), quantities: chartQuantities(text),
    })) }));

  function checkText(text: string, path: string, section?: 'summary' | 'history' | 'medications' | 'notes' | 'allergies'): void {
    const words = ` ${leakWords(text)} `;
    const withoutPatient = patientName ? words.replaceAll(` ${patientName} `, ' ') : words;
    const contains = (phrase: string) => phrase.length > 0 && words.includes(` ${phrase} `);
    check(!kinship.test(withoutPatient) &&
      !relativeTerms.some(term => term && withoutPatient.includes(` ${term} `)),
      path, 'refer to visitors anonymously without names or relationships');
    const chartDiagnosis = section === 'summary' || section === 'history';
    check(!diagnosisTerms.some(contains) && (!chartDiagnosis || !chartDiagnosisTerms.some(contains)),
      path, 'reveals the case diagnosis');
    const chart = section && section !== 'allergies';
    const content = chart ? [...chartContentWords(text)] : [];
    const counts = chart ? new Set(chartQuantities(text)) : new Set<string>();
    for (const { id, phrases } of hiddenFacts) {
      check(!phrases.some(phrase => contains(phrase.full) ||
        phrase.quantities.some(quantity => counts.has(quantity)) ||
        content.filter(word => phrase.content.has(word)).length >= 2), path, `reveals hidden fact ${id}`);
    }
  }

  checkText(c.title, 'title');
  checkText(c.studentTask, 'studentTask');
  checkText(c.scenarioCard, 'scenarioCard');
  checkText(c.openingLine, 'openingLine');
  if (c.encounter) checkText(c.encounter.context, 'encounter.context');
  if (c.encounter?.hallway) checkText(c.encounter.hallway.place, 'encounter.hallway.place');
  c.objectives?.forEach(({ text }, index) => checkText(text, `objectives[${index}].text`));
  checkText(c.record.summary, 'record.summary', 'summary');
  for (const key of ['history', 'medications', 'allergies', 'notes'] as const) {
    c.record[key].forEach((text, index) => checkText(text, `record.${key}[${index}]`, key));
  }
  c.record.relatives.forEach(({ notes, openingLine }, index) => {
    if (notes) checkText(notes, `record.relatives[${index}].notes`);
    if (openingLine) checkText(openingLine, `record.relatives[${index}].openingLine`);
  });
}

export function validateCase(value: unknown, id: string): asserts value is CaseFile {
  const caseFile = object(value, 'case');
  check(caseFile.id === id, 'id', `expected ${id} to match the filename`);
  strings(caseFile, 'case', 'title', 'scenarioCard', 'studentTask', 'diagnosis', 'openingLine');
  oneOf(caseFile.specialty, 'specialty', ['neurology']);
  oneOf(caseFile.setting, 'setting', ['desk', 'bed']);

  if (caseFile.source !== undefined) {
    const source = object(caseFile.source, 'source');
    oneOf(source.kind, 'source.kind', ['published_case_report', 'authored', 'generated']);
    for (const key of ['dataset', 'id', 'title', 'url', 'license', 'note']) {
      if (source[key] !== undefined) nonemptyString(source[key], `source.${key}`);
    }
    if (typeof source.url === 'string') {
      check(/^https?:\/\//i.test(source.url) && URL.canParse(source.url), 'source.url', 'expected an HTTP(S) URL');
    }
  }

  const patient = object(caseFile.patient, 'patient');
  strings(patient, 'patient', 'name', 'occupation', 'personality', 'speechStyle');
  oneOf(patient.voice, 'patient.voice', REALTIME_VOICES);
  check(typeof patient.age === 'number' && Number.isFinite(patient.age) && patient.age > 0, 'patient.age', 'expected a positive age');
  oneOf(patient.sex, 'patient.sex', ['M', 'F']);
  const patientVoiceGender = voiceGender(patient.voice as string | undefined);
  check(!patientVoiceGender || patientVoiceGender === patient.sex, 'patient.voice',
    `voice "${String(patient.voice)}" does not fit patient sex ${String(patient.sex)}`);
  oneOf(patient.baselineMood, 'patient.baselineMood', ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep']);
  checkAvatar(patient.avatar, 'patient.avatar');
  check(patient.avatar.body === patient.sex, 'patient.avatar.body', 'must match patient.sex');

  const encounter = object(caseFile.encounter, 'encounter');
  oneOf(encounter.entry, 'encounter.entry', ['knock_enter', 'patient_enters', 'hallway']);
  nonemptyString(encounter.context, 'encounter.context');
  if (encounter.timeLimitMin !== undefined) {
    const minutes = encounter.timeLimitMin;
    check(typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0,
      'encounter.timeLimitMin', 'expected a positive duration in minutes');
  }
  let hallwayRelativeId: string | undefined;
  if (encounter.entry === 'hallway' || encounter.hallway !== undefined) {
    const hallwayDetails = object(encounter.hallway, 'encounter.hallway');
    nonemptyString(hallwayDetails.relativeId, 'encounter.hallway.relativeId');
    nonemptyString(hallwayDetails.place, 'encounter.hallway.place');
    hallwayRelativeId = hallwayDetails.relativeId;
  }

  const objectiveIds = new Set<string>();
  array(caseFile.objectives, 'objectives').forEach((entry, index) => {
    const path = `objectives[${index}]`;
    const objective = object(entry, path);
    nonemptyString(objective.id, `${path}.id`);
    check(!objectiveIds.has(objective.id), `${path}.id`, `duplicate objective id ${objective.id}`);
    objectiveIds.add(objective.id);
    nonemptyString(objective.text, `${path}.text`);
    const linkedIds = array(objective.rubricIds, `${path}.rubricIds`);
    check(linkedIds.length > 0, `${path}.rubricIds`, 'expected at least one rubric id');
    linkedIds.forEach((rubricId, rubricIndex) => {
      const rubricPath = `${path}.rubricIds[${rubricIndex}]`;
      nonemptyString(rubricId, rubricPath);
      check(rubricIds.has(rubricId), rubricPath, `unknown rubric id ${rubricId}`);
    });
  });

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
    if (fact.style !== undefined) oneOf(fact.style, `${path}.style`, ['direct', 'vague']);
    checkLadder(fact, path);
  });

  if (caseFile.sourceChunks !== undefined) {
    const chunkIds = new Set<string>();
    array(caseFile.sourceChunks, 'sourceChunks').forEach((entry, index) => {
      const path = `sourceChunks[${index}]`;
      const chunk = object(entry, path);
      nonemptyString(chunk.id, `${path}.id`);
      check(!chunkIds.has(chunk.id), `${path}.id`, `duplicate chunk id ${chunk.id}`);
      chunkIds.add(chunk.id);
      nonemptyString(chunk.text, `${path}.text`);
      check(chunk.text.length <= 600, `${path}.text`, 'expected at most 600 characters');
      array(chunk.factIds, `${path}.factIds`).forEach((factId, factIndex) => {
        const factPath = `${path}.factIds[${factIndex}]`;
        nonemptyString(factId, factPath);
        check(factIds.has(factId), factPath, `unknown fact id ${factId}`);
      });
    });
  }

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
    oneOf(exam.test, `${path}.test`, [...requiredExams, 'show_teeth', 'walk']);
    check(!examTests.has(exam.test), `${path}.test`, `duplicate exam test ${exam.test}`);
    examTests.add(exam.test);
    nonemptyString(exam.finding, `${path}.finding`);
    oneOf(exam.deficit, `${path}.deficit`, deficits);
  });
  for (const test of requiredExams) check(examTests.has(test), 'exam', `missing finding for ${test}`);
  if (id === 'tia-teacher-anxious') check(examTests.has('walk'), 'exam', 'missing finding for walk');
  if (id === 'stroke-truck-driver' || id === 'stroke-son-hallway') {
    check(!examTests.has('walk'), 'exam', 'gait testing awaits a mobility safety assessment');
  }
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
  const relativeIds = new Set<string>();
  // The patient wears the base appearance. Only relative looks are applied by the scene.
  const avatarLooks = new Map([[patient.avatar.url, new Set(['base'])]]);
  const voices = new Set([patient.voice]);
  array(record.relatives, 'record.relatives').forEach((entry, index) => {
    const path = `record.relatives[${index}]`;
    const relative = object(entry, path);
    nonemptyString(relative.id, `${path}.id`);
    check(/^[a-z][a-z0-9_-]*$/.test(relative.id), `${path}.id`, 'expected a lowercase id matching [a-z][a-z0-9_-]*');
    check(!relativeIds.has(relative.id), `${path}.id`, `duplicate relative id ${relative.id}`);
    relativeIds.add(relative.id);
    strings(relative, path, 'name', 'relation', 'relationship');
    boolean(relative.authorized, `${path}.authorized`);
    for (const key of ['notes', 'personality', 'speechStyle']) {
      if (relative[key] !== undefined) nonemptyString(relative[key], `${path}.${key}`);
    }
    for (const key of ['present', 'patientWantsPresent']) {
      if (relative[key] !== undefined) boolean(relative[key], `${path}.${key}`);
    }
    const isHallwaySpeaker = relative.id === hallwayRelativeId;
    const needsVoiceAndAvatar = relative.present === true || isHallwaySpeaker;
    if (needsVoiceAndAvatar || relative.voice !== undefined) {
      oneOf(relative.voice, `${path}.voice`, REALTIME_VOICES);
      check(!voices.has(relative.voice), `${path}.voice`, `duplicate voice ${relative.voice}`);
      voices.add(relative.voice);
    }
    const lookColors = ['', ''];
    if (relative.look !== undefined) {
      const look = object(relative.look, `${path}.look`);
      for (const [index, key] of ['outfit', 'hair'].entries()) {
        const color = look[key];
        if (color !== undefined) {
          check(typeof color === 'string' && /^#[\da-f]{6}$/i.test(color), `${path}.look.${key}`, 'expected a #RRGGBB hex colour');
          lookColors[index] = color.toLowerCase();
        }
      }
    }
    let relativeBody: CaseFile['patient']['avatar']['body'] | undefined;
    if (needsVoiceAndAvatar || relative.avatar !== undefined) {
      checkAvatar(relative.avatar, `${path}.avatar`);
      const { url, body } = relative.avatar;
      const look = lookColors.some(Boolean) ? lookColors.join('/') : '';
      const seen = avatarLooks.get(url);
      if (seen) {
        check(url === fallbackByBody[body] && look && !seen.has('') && !seen.has(look),
          `${path}.avatar.url`, `duplicate avatar URL ${url} requires distinct RPM looks`);
        seen.add(look);
      } else {
        avatarLooks.set(url, new Set([look]));
      }
      relativeBody = body;
    }
    const relativeVoiceGender = voiceGender(relative.voice as string | undefined);
    check(!relativeVoiceGender || !relativeBody || relativeVoiceGender === relativeBody, `${path}.voice`,
      `voice "${String(relative.voice)}" does not fit avatar body ${String(relativeBody)}`);
    if (isHallwaySpeaker || relative.openingLine !== undefined) nonemptyString(relative.openingLine, `${path}.openingLine`);
    if (relative.concerns !== undefined) {
      array(relative.concerns, `${path}.concerns`).forEach((concern, concernIndex) =>
        nonemptyString(concern, `${path}.concerns[${concernIndex}]`));
    }
    if (relative.knowsFactIds !== undefined) {
      array(relative.knowsFactIds, `${path}.knowsFactIds`).forEach((factId, factIndex) => {
        const factPath = `${path}.knowsFactIds[${factIndex}]`;
        nonemptyString(factId, factPath);
        check(factIds.has(factId), factPath, `unknown fact id ${factId}`);
      });
    }
  });
  if (hallwayRelativeId !== undefined) {
    check(relativeIds.has(hallwayRelativeId), 'encounter.hallway.relativeId', `unknown relative id ${hallwayRelativeId}`);
  }

  const outcome = object(caseFile.outcome, 'outcome');
  if (outcome.withdrawsIfTrustBelow !== undefined) numberInRange(outcome.withdrawsIfTrustBelow, 'outcome.withdrawsIfTrustBelow', 0, 100);
  if (outcome.note !== undefined) nonemptyString(outcome.note, 'outcome.note');
  const trust = object(caseFile.trust, 'trust');
  numberInRange(trust.start, 'trust.start', 45, 50);
  checkStudentText(caseFile as unknown as CaseFile);
}
