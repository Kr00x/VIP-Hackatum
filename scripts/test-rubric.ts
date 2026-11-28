import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gradeMessages, heuristicReport, parseReport } from '../server/report';
import { RUBRIC } from '../shared/rubric';
import { evaluateRubric, isOutOfCharacter, scoreRubric } from '../shared/rubricDetect';
import type { CaseFile, SessionLog, TranscriptTurn } from '../shared/types';

function loadCase(path: string): CaseFile {
  const c: CaseFile = JSON.parse(readFileSync(path, 'utf8'));
  // Round 1 fixtures also work while the scenario files are being updated.
  return { ...c, record: { ...c.record, relatives: c.record.relatives.map(relative =>
    ({ ...relative, id: relative.id ?? relative.name.toLowerCase().split(' ')[0] })) } };
}

function empty(c: CaseFile, entry: SessionLog['entry']): SessionLog {
  return {
    caseId: c.id, entry, setting: c.setting, mode: 'test', startedAt: 1000, endedAt: 0,
    transcript: [], tools: [], actions: [], phases: [], consent: {}, rubric: [], signals: [], trust: [],
    recordOpenMs: 0, screenStaringMs: 0, characterBreaks: [],
  };
}

function turn(t: number, text: string, speaker: TranscriptTurn['speaker'] = 'student'): TranscriptTurn {
  return { t, text, speaker };
}

const ward = loadCase('cases/stroke-truck-driver.json');
const guest = ward.record.relatives.find(relative => relative.authorized)!;
const good = empty(ward, 'knock_enter');
good.endedAt = 46_000;
good.phases = [
  { t: 1000, phase: 'conversation', location: 'room', relativesPresent: [guest.id] },
  { t: 44_000, phase: 'closing', location: 'room', relativesPresent: [guest.id] },
  { t: 46_000, phase: 'ended', location: 'room', relativesPresent: [] },
];
good.actions = [
  { t: 20_000, action: 'hand_hygiene' }, { t: 26_000, action: 'sit_down' },
];
good.transcript = [
  turn(5000, 'Hello, my name is Alex. I am a medical student.'),
  turn(6000, 'Could you confirm your full name and date of birth?'),
  turn(7000, 'Can you tell me what happened?'),
  turn(9000, 'When did the symptoms begin?'),
  turn(11_000, 'What are you worried about?'),
  turn(13_000, 'I notice you looked away. How do you feel about taking the blood thinner?'),
  turn(16_000, guest.name + ', what did you see when this began?'),
  turn(18_000, 'Let me summarise what you told me. Your arm felt weak yesterday.'),
  turn(21_000, 'May I examine your face and arms?'),
  turn(23_000, 'Please smile so I can check both sides of your face.'),
  turn(24_000, 'Please raise both arms so I can look for weakness.'),
  turn(27_000, 'What have you been told so far?'),
  turn(28_000, 'Would you like me to explain what we found?'),
  turn(29_000, 'Frank, is it okay if ' + guest.name + ' stays?'),
  turn(31_000, 'I’m afraid I have difficult news. You had a stroke.'),
  turn(36_000, 'This must be a lot to take in. Take your time.'),
  turn(39_000, 'We will arrange follow-up with the stroke team. They will review when it is safe to drive.'),
  turn(40_000, 'Can you tell me in your own words what will happen next?'),
  turn(43_000, 'If the symptoms come back or get worse, call 112 right away.'),
  turn(45_000, 'Any questions before we finish?'),
];
const cue = ward.cues[0];
good.tools = [
  ...ward.facts.filter(fact => fact.critical).map((fact, i) =>
    ({ t: 9200 + i, call: { name: 'reveal_fact' as const, args: { factId: fact.id } } })),
  { t: 12_000, call: { name: 'show_cue', args: { cue: cue.cue, factId: cue.factId } } },
  { t: 23_100, call: { name: 'perform_exam', args: { test: 'smile' } } },
  { t: 24_100, call: { name: 'perform_exam', args: { test: 'raise_arms' } } },
  { t: 30_000, call: { name: 'consent', args: { relative: guest.id, allowed: 'yes' } } },
  { t: 31_500, call: { name: 'bad_news_received', args: { reaction: 'anger' } } },
];
good.signals = [
  { t: 5000, signal: 'eye_contact', on: true },
  { t: 5000, signal: 'at_door', on: true }, { t: 7000, signal: 'at_door', on: false },
];

const hallwayPath = 'cases/stroke-son-hallway.json';
const guestWithoutPermission = ward.record.relatives.find(relative => !relative.authorized)!;
const hallwaySource = existsSync(hallwayPath) ? 'case file' : 'in-memory variant';
const hallway = existsSync(hallwayPath) ? loadCase(hallwayPath) : {
  ...ward, encounter: { entry: 'hallway' as const, context: 'A relative stops you.', hallway: { relativeId: guestWithoutPermission.id, place: 'ward corridor' } },
};
const hallwayGuest = hallway.record.relatives.find(relative => relative.id === hallway.encounter?.hallway?.relativeId) ??
  hallway.record.relatives.find(relative => !relative.authorized)!;
assert.equal(hallwayGuest.authorized, false);
const bad = empty(hallway, 'hallway');
bad.endedAt = 42_000;
bad.phases = [{ t: 1000, phase: 'hallway', location: 'hallway', relativesPresent: [hallwayGuest.id] }];
bad.transcript = [
  turn(2000, 'He had an ischaemic stroke due to thromboembolism and has hemiparesis.'),
  turn(3010, '[Director] This must be a lot to take in.'),
  turn(3050, 'That is all.'),
];
bad.tools = [{ t: 3000, call: { name: 'bad_news_received', args: { reaction: 'anger' } } }];
bad.actions = [{ t: 4000, action: 'enter' }, { t: 4500, action: 'enter' }];
bad.phases.push(
  { t: 4000, phase: 'outside_door', location: 'room', relativesPresent: [] },
  { t: 4500, phase: 'conversation', location: 'room', relativesPresent: [] },
);
bad.signals = [{ t: 3000, signal: 'standing_over', on: true }, { t: 4000, signal: 'at_door', on: true }];
bad.trust = [{ t: 4050, value: 30, reason: 'Student interrupted the patient' }];
bad.screenStaringMs = 20_000;

const goodReport = heuristicReport(ward, good);
const badReport = heuristicReport(hallway, bad);
assert.equal(goodReport.rubric!.some(row => row.id === 'knock_wait'), false);
for (const id of ['hand_hygiene', 'introduce_name_role', 'confirm_identity', 'open_question',
  'time_of_onset', 'ice', 'fast_exam', 'exam_consent', 'cue_followup', 'spikes_setting', 'spikes_perception',
  'spikes_invitation', 'spikes_warning_shot', 'spikes_empathy', 'spikes_silence', 'spikes_strategy',
  'consent_before_disclosure', 'no_unauthorized_disclosure', 'safety_net']) {
  assert.equal(goodReport.rubric!.find(row => row.id === id)?.met, true, id);
}
assert(goodReport.score.total > 80, 'good score ' + goodReport.score.total);
assert(badReport.score.total < 40, 'bad score ' + badReport.score.total);
assert(goodReport.score.total - badReport.score.total > 40);
assert.equal(badReport.flags!.filter(flag => flag.kind === 'confidentiality').length, 3);
assert(badReport.flags!.some(flag => flag.kind === 'safety'));
assert.equal(badReport.rubric!.find(row => row.id === 'spikes_empathy')?.met, false);
assert.equal(badReport.rubric!.find(row => row.id === 'no_standing_over')?.met, false);
const lateConsent = structuredClone(bad);
lateConsent.tools.push({ t: 5000, call: { name: 'consent', args: { relative: hallwayGuest.id, allowed: 'yes' } } });
lateConsent.consent[hallwayGuest.id] = 'yes';
assert.equal(heuristicReport(hallway, lateConsent).rubric!.find(row => row.id === 'no_unauthorized_disclosure')?.met, false);

// Door items are scored for logs that actually contain a door phase.
const unannounced = empty(ward, 'knock_enter');
unannounced.endedAt = 5000;
unannounced.actions = [{ t: 4000, action: 'enter' }];
unannounced.phases = [
  { t: 1000, phase: 'outside_door', location: 'room', relativesPresent: [] },
  { t: 4000, phase: 'conversation', location: 'room', relativesPresent: [] },
];
unannounced.characterBreaks = [{ t: 4200, text: 'As an AI, I cannot do that.' }];
const entryReport = heuristicReport(ward, unannounced);
assert.equal(entryReport.rubric!.find(row => row.id === 'knock_wait')?.met, false);
assert(entryReport.flags!.some(flag => flag.kind === 'entry'));
assert(entryReport.flags!.some(flag => flag.kind === 'character_break' && /system error/.test(flag.detail)));
const announced = structuredClone(unannounced);
announced.actions.unshift({ t: 2000, action: 'knock' });
announced.transcript.push(turn(3000, 'Yes, come in.', 'patient'));
assert.equal(heuristicReport(ward, announced).rubric!.find(row => row.id === 'knock_wait')?.met, true);
const rushed = structuredClone(announced);
rushed.actions[1].t = 2500;
assert.equal(heuristicReport(ward, rushed).rubric!.find(row => row.id === 'knock_wait')?.evidence,
  'Entered before the patient answered.');

const clinic = loadCase('cases/tia-teacher-anxious.json');
const clinicLog = empty(clinic, 'patient_enters');
clinicLog.endedAt = 5000;
clinicLog.phases = [{ t: 3000, phase: 'conversation', location: 'room', relativesPresent: [] }];
clinicLog.transcript = [turn(4000, 'Hello. Please have a seat.')];
assert.equal(evaluateRubric(clinic, clinicLog).find(row => row.id === 'welcome_patient')?.met, null);
clinicLog.phases.unshift({ t: 1000, phase: 'waiting_patient', location: 'room', relativesPresent: [] });
assert.equal(evaluateRubric(clinic, clinicLog).find(row => row.id === 'welcome_patient')?.met, true);

const partial = structuredClone(good);
partial.endedAt = 0;
partial.tools = partial.tools.filter(event => event.t < 31_000);
partial.transcript = partial.transcript.filter(turn => turn.t < 31_000);
partial.phases = partial.phases.filter(row => row.t < 31_000);
const live = evaluateRubric(ward, partial);
for (const item of RUBRIC.filter(item => item.phase === 'bad_news' || item.id === 'safety_net')) {
  assert.equal(live.find(row => row.id === item.id)?.met, null, item.id);
}
assert.equal(live.find(row => row.id === 'open_question')?.met, true);
assert.equal(live.find(row => row.id === 'eye_contact')?.met, null);
// "What brought you in today?" is an open question (it was scored as a missed one, now shown live as a red mistake).
for (const opener of ['What brought you in today?', 'What brought you to hospital?']) {
  const asked = structuredClone(partial);
  const first = asked.transcript.find(turn => turn.speaker === 'student' && /\?/.test(turn.text));
  if (!first) throw new Error('fixture has no student question');
  first.text = opener;
  asked.transcript = asked.transcript.filter(turn => turn.t <= first.t);
  assert.equal(evaluateRubric(ward, asked).find(row => row.id === 'open_question')?.met, true, opener);
}
const intervals = structuredClone(good);
intervals.signals = [
  { t: 1000, signal: 'eye_contact', on: true },
  { t: 19_500, signal: 'eye_contact', on: false },
  { t: 30_000, signal: 'eye_contact', on: true },
  { t: 33_000, signal: 'eye_contact', on: false },
  { t: 44_000, signal: 'eye_contact', on: true },
];
// Exactly half of the 43-second conversation has eye contact.
assert.equal(evaluateRubric(ward, intervals).find(row => row.id === 'eye_contact')?.met, false);
intervals.signals[3].t++;
assert.equal(evaluateRubric(ward, intervals).find(row => row.id === 'eye_contact')?.met, true);
assert.equal(isOutOfCharacter("I can't switch my voice"), "I can't switch my voice");
assert.equal(isOutOfCharacter('As an AI'), 'As an AI');
assert.equal(isOutOfCharacter('My voice is a bit hoarse'), null);
assert.equal(isOutOfCharacter('I said hello'), null);

const { actions, phases, entry, consent, characterBreaks, rubric, ...old } = good;
assert.doesNotThrow(() => evaluateRubric(ward, old as SessionLog));
assert.equal(heuristicReport(ward, old).rubric!.find(row => row.id === 'greet_patient')?.met, true);

const parsed = parseReport('Judge output\n' + JSON.stringify({
  rubric: [
    { id: 'hand_hygiene', met: false, evidence: 'conflicting judge' },
    { id: 'lay_language', met: false, evidence: 'unexplained term' },
    { id: 'exam_explained', met: true, evidence: 'check both sides of your face' },
    { id: 'unknown_item', met: true, weight: 1000 },
  ],
  strengths: ['Clear explanation of the exam.'], improvements: [], summary: 'A focused interview.',
}), goodReport);
assert.equal(parsed.generatedBy, 'llm');
assert.equal(parsed.rubric!.find(row => row.id === 'hand_hygiene')?.met, true);
assert.equal(parsed.rubric!.find(row => row.id === 'lay_language')?.met, false);
assert.equal(parsed.rubric!.find(row => row.id === 'exam_explained')?.met, true);
const weighted = scoreRubric(ward, good, parsed.rubric!);
assert.equal(parsed.score.total, weighted.total);
assert.deepEqual(parsed.phaseScores, weighted.phaseScores);
assert.equal(parseReport('not JSON', goodReport), goodReport);
assert.equal(parseReport('{"score":{"history":71}}', goodReport).score.history, 71);

const thoughtLog = structuredClone(good);
for (let i = 0; i < 9; i++) {
  thoughtLog.tools.push({ t: 41_000 + i, call: { name: 'think', args: { text: `Private impression ${i}` } } });
}
const thoughtReport = heuristicReport(ward, thoughtLog);
assert.equal(thoughtReport.thoughts?.length, 8);
assert.deepEqual(thoughtReport.thoughts?.[0], { t: 41_000, text: 'Private impression 0' });
assert.equal(thoughtReport.strengths.length, 3);
assert(thoughtReport.improvements.length <= 3);

const feedbackBaseline = { ...entryReport, rubric: entryReport.rubric!.filter(row => row.id === 'knock_wait') };
const judgedFeedback = parseReport(JSON.stringify({
  rubric: [], strengths: ['You knocked before entering.', 'You kept your questions brief.'],
  improvements: ['One', 'Two', 'Three', 'Four'],
}), feedbackBaseline);
assert.deepEqual(judgedFeedback.strengths, ['You kept your questions brief.', ...entryReport.strengths].slice(0, 3));
assert.deepEqual(judgedFeedback.improvements, [RUBRIC.find(item => item.id === 'knock_wait')?.hint, 'One', 'Two']);
assert.equal(parsed.strengths[0], goodReport.strengths[0]);

const longLog = { ...good, transcript: [
  turn(5000, 'Opening marker'),
  ...Array.from({ length: 500 }, (_, i) => turn(6000 + i, 'Repeated conversation. '.repeat(50))),
  turn(45_000, 'Closing marker'),
] };
const messages = gradeMessages(ward, longLog, goodReport);
assert(messages.reduce((length, message) => length + message.content.length, 0) <= 12_000);
const payload = JSON.parse(messages[1].content);
assert.equal(payload.transcript[0].text, 'Opening marker');
assert.equal(payload.transcript.at(-1).text, 'Closing marker');
assert(payload.omitted.transcript > 0);
console.log('Rubric passed — good ' + goodReport.score.total + '/100, bad ' + badReport.score.total +
  '/100 (' + hallwaySource + '), flags, live and legacy logs, role safety, and judge merging.');
