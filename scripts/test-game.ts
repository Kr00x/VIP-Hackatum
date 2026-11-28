import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { AppEvents, CaseFile, NonverbalSignal, SessionLog, StudentAction } from '../shared/types';
import { bus } from '../web/src/bus';
import { createGame } from '../web/src/game/index';
import { allowedFactIds } from '../web/src/game/disclosure';
import { tuning } from '../web/src/game/tuning';

const fixture: CaseFile = {
  id: 'game-fixture', title: 'Game fixture', specialty: 'neurology', setting: 'bed',
  scenarioCard: 'A patient is waiting at the bedside.', studentTask: 'Take a history.',
  patient: {
    name: 'Alex', age: 60, sex: 'M', occupation: 'Driver', personality: 'Reserved',
    speechStyle: 'Brief', avatar: { url: '/avatars/test.glb', body: 'M' },
    voice: 'ash', baselineMood: 'neutral',
  },
  diagnosis: 'Fixture diagnosis', openingLine: 'Hello.',
  facts: [
    { id: 'symptoms', category: 'complaint', text: 'Weakness', layPhrase: 'I felt weak.', disclose: { type: 'on_ask' } },
    { id: 'medication', category: 'medication', text: 'Misses doses', layPhrase: 'I forget sometimes.', disclose: { type: 'trust', min: 55 } },
    { id: 'private', category: 'concern', text: 'Worried about work', layPhrase: 'I need this job.', disclose: { type: 'relative_absent' } },
  ],
  cues: [{ id: 'meds-cue', factId: 'medication', cue: 'looks_away', triggerTopic: 'questions about medication', correctReading: 'Worried about missed doses' }],
  exam: [], symptoms: [],
  record: { summary: '', history: [], medications: [], allergies: [], relatives: [], notes: [] },
  outcome: { leavesIfTrustBelow: 40 }, trust: { start: 50 },
  badNews: {
    severe: true, news: 'You need to stop driving.', reaction: 'denial',
    question: 'What did the patient show?', options: ['Denial', 'Relief'], correctIndex: 0,
    explanation: 'The patient struggled to accept the news.',
  },
};

function signal(name: NonverbalSignal, on = true): void {
  bus.emit('nonverbal:signal', { t: Date.now(), signal: name, on });
}

function student(text: string): void {
  bus.emit('transcript', { t: Date.now(), speaker: 'student', text });
}

const game = createGame();
function printState(label: string): void {
  const { trust, allowedFactIds } = game.getState();
  console.log(`${label} | trust ${trust} | allowed facts ${allowedFactIds.join(', ')}`);
}

let now = Date.now();
const fakeClock = mock.method(Date, 'now', () => now);
const hints: string[] = [];
const notes: string[] = [];
const offHint = bus.on('hint', ({ text }) => hints.push(text));
const offState = bus.on('patient:state', ({ nonverbalNote }) => {
  if (nonverbalNote) notes.push(nonverbalNote);
});

try {
  game.start(fixture, 'training', 'bed');
  assert.deepEqual(game.getState().allowedFactIds, ['symptoms', 'private']);
  assert.deepEqual(allowedFactIds(fixture.facts, 55, true), ['symptoms', 'medication']);
  bus.emit('patient:tool', { name: 'show_cue', args: { cue: 'looks_away', factId: 'medication' } });
  assert.match(hints[0], /looked away.*medication/);
  signal('at_door');
  now += tuning.doorDelayMs;
  signal('at_door');
  assert.equal(game.getState().trust, 50);
  bus.emit('student:speaking', { speaking: true });
  assert.equal(game.getState().trust, 42);
  assert.match(hints[1], /door/);
  printState('Talking from the door');

  signal('at_door', false);
  signal('eye_level');
  student('My name is Dr Lee. That sounds difficult.');
  student('I understand.');
  assert.equal(game.getState().trust, 60);
  assert.deepEqual(game.getState().allowedFactIds, ['symptoms', 'medication', 'private']);
  printState('Eye level, introduction, and empathy');
  signal('arms_crossed');
  assert.equal(notes.length, 1);
  now += tuning.reactionCooldownMs;
  signal('turned_away');
  assert.equal(notes.length, 2);
  assert.equal(game.stop().transcript.length, 2);

  const trainingHints = hints.length;
  game.start(fixture, 'test', 'desk');
  signal('standing_over');
  assert.equal(game.getState().trust, 50);
  bus.emit('patient:speaking', { speaking: true });
  signal('eye_contact', true);
  assert.equal(game.getState().trust, 54);
  bus.emit('record:toggle', { open: true });
  signal('eye_contact', false);
  const stareDuration = Math.max(tuning.screenStaringDelayMs, tuning.noEyeContactDelayMs) + 500;
  now += stareDuration;
  bus.emit('student:speaking', { speaking: true });
  bus.emit('student:speaking', { speaking: true });
  assert.equal(game.getState().trust, 37);
  assert.equal(game.getState().shouldLeave, true);
  assert.equal(hints.length, trainingHints);
  printState('Reading the record and interrupting');
  const log = game.stop();
  assert.equal(log.recordOpenMs, stareDuration);
  assert.equal(log.screenStaringMs, stareDuration);
  student('I understand.');
  assert.equal(game.stop().transcript.length, 0);

  game.start(fixture, 'test', 'bed');
  signal('standing_over');
  bus.emit('nonverbal:state', {
    t: now, mode: 'far', source: 'camera', faceVisible: true, eyeContact: false,
    smile: 0, frown: 0, leaningIn: false, turnedAway: false, armsCrossed: false,
    zone: 'bedside', posture: 'standing', head: { x: 0, y: 0, z: 1 },
  });
  bus.emit('patient:speaking', { speaking: true });
  bus.emit('record:toggle', { open: true });
  now += stareDuration;
  bus.emit('record:toggle', { open: false });
  assert.equal(game.getState().trust, 45);
  assert.equal(game.stop().screenStaringMs, 0);
  printState('Standing over the bed with far tracking');
} finally {
  game.stop();
  offState();
  offHint();
  fakeClock.mock.restore();
}

let quizzes = 0;
const offQuiz = bus.on('quiz:open', () => {
  quizzes++;
  bus.emit('quiz:answer', { answerIndex: 1, correct: false });
  bus.emit('quiz:answer', { answerIndex: 0, correct: true });
});
function deliverNews(): void {
  bus.emit('patient:tool', { name: 'bad_news_received', args: { reaction: 'denial' } });
}

try {
  game.start(fixture, 'training', 'bed');
  deliverNews();
  assert.equal(game.stop().quiz, undefined);

  game.start(fixture, 'training', 'bed');
  deliverNews();
  deliverNews();
  assert.equal(game.getState().badNewsDelivered, true);
  assert.equal(quizzes, 0);
  await wait(tuning.quizDelayMs);
  assert.equal(quizzes, 1);
  const log = game.stop();
  assert.equal(log.tools.length, 2);
  assert.equal(log.quiz?.answerIndex, 1);
  assert.equal(log.quiz.correctIndex, 0);
  printState('Severe-news quiz completed');
} finally {
  game.stop();
  offQuiz();
}

const linda = {
  id: 'linda', name: 'Linda', relation: 'wife', relationship: 'supportive', authorized: true, present: true,
};
const ward: CaseFile = { ...fixture, record: { ...fixture.record, relatives: [linda] } };
const readCase = (url: URL) => JSON.parse(readFileSync(url, 'utf8')) as CaseFile;
const hallwayFile = new URL('../cases/stroke-son-hallway.json', import.meta.url);
function hallwayCase(): CaseFile {
  if (existsSync(hallwayFile)) return readCase(hallwayFile);
  const stroke = readCase(new URL('../cases/stroke-truck-driver.json', import.meta.url));
  const relatives = stroke.record.relatives.map((r) => ({ ...r, id: r.id || r.name.toLowerCase() }));
  const son = relatives.find(({ relation }) => relation === 'son')!;
  return {
    ...stroke,
    record: { ...stroke.record, relatives },
    encounter: { entry: 'hallway', context: '', hallway: { relativeId: son.id, place: 'corridor' } },
  };
}

const rubricSnapshots: SessionLog[] = [];
const encounterGame = createGame({
  now: () => now,
  isOutOfCharacter: (text) => text.includes('I am an AI') ? 'I am an AI' : null,
  evaluateRubric: (_c, snapshot) => {
    rubricSnapshots.push(snapshot);
    return [{ id: 'entry-test', met: snapshot.phases.some(({ phase }) => phase === 'conversation') }];
  },
});
const directorNotes: AppEvents['director:note'][] = [];
const personaSwitches: string[] = [];
const phases: AppEvents['encounter:phase'][] = [];
const rubricUpdates: AppEvents['rubric:update'][] = [];
const encounterHints: AppEvents['hint'][] = [];
const stopListening = [
  bus.on('director:note', (note) => directorNotes.push(note)),
  bus.on('persona:switch', ({ persona }) => personaSwitches.push(persona)),
  bus.on('encounter:phase', (phase) => phases.push(phase)),
  bus.on('rubric:update', (result) => rubricUpdates.push(result)),
  bus.on('hint', (hint) => encounterHints.push(hint)),
];
const act = (action: StudentAction) => bus.emit('student:action', { action });
const turn = (speaker: AppEvents['transcript']['speaker'], text: string, who?: string) => {
  bus.emit('transcript', { t: now, speaker, text, who });
};

try {
  encounterGame.start(ward, 'training', 'bed');
  assert.equal(encounterGame.getState().phase, 'outside_door');
  assert.deepEqual(encounterGame.getState().consent, { linda: 'unknown' });
  assert.deepEqual(phases.at(-1), { phase: 'outside_door', location: 'room', relativesPresent: ['linda'] });
  act('call_in');
  assert.deepEqual(encounterHints.at(-1), { text: 'Not possible here', kind: 'info' });
  act('knock');
  assert.deepEqual(directorNotes.at(-1), { text: '[Event] Someone knocks on your door.', respond: true });
  turn('patient', 'Yes, come in.');
  act('enter');
  assert.equal(encounterGame.getState().phase, 'conversation');
  assert.deepEqual(directorNotes.at(-1), { text: '[Event] The doctor comes into your room.', respond: false });
  assert.equal(rubricSnapshots.length, 1);
  assert.deepEqual(rubricSnapshots[0].actions, []);
  assert.equal(rubricSnapshots[0].endedAt, 0);

  now += 1_000;
  await wait(tuning.sampleIntervalMs + 25);
  assert.equal(rubricSnapshots.length, 2);
  assert.deepEqual(rubricUpdates.map(({ met }) => met), [false, true]);
  const wardLog = encounterGame.stop();
  assert.deepEqual(wardLog.actions.map(({ action }) => action), ['knock', 'enter']);
  assert.deepEqual(wardLog.phases.map(({ phase }) => phase), ['outside_door', 'conversation', 'ended']);
  assert.deepEqual(wardLog.rubric, [{ id: 'entry-test', met: true }]);
  assert.equal(rubricSnapshots.length, 3);
  assert.equal(rubricSnapshots.at(-1)?.endedAt, now);
  assert.equal(rubricUpdates.length, 2);

  encounterGame.start(ward, 'test', 'bed');
  act('enter');
  assert.deepEqual(directorNotes.at(-1), { text: '[Event] The doctor walks in without knocking.', respond: true });
  encounterGame.stop();

  encounterGame.start(ward, 'test', 'bed');
  act('knock');
  act('enter');
  assert.deepEqual(directorNotes.at(-1), { text: '[Event] The doctor walks in before you answered.', respond: true });
  encounterGame.stop();

  const clinic: CaseFile = { ...fixture, setting: 'desk', encounter: { entry: 'patient_enters', context: '', timeLimitMin: 3 } };
  encounterGame.start(clinic, 'test', 'desk');
  turn('student', '[Director] Come in, please.');
  assert.equal(encounterGame.getState().phase, 'waiting_patient');
  turn('student', 'Come in, please.');
  turn('student', 'Come in, please.');
  assert.equal(encounterGame.getState().phase, 'conversation');
  assert.deepEqual(directorNotes.at(-1), {
    text: '[Event] The doctor calls you in. You walk into the clinic room and sit down.', respond: true,
  });
  turn('student', 'Any questions?');
  assert.equal(encounterGame.getState().phase, 'conversation');
  now += 60_000;
  await wait(tuning.sampleIntervalMs + 25);
  assert.deepEqual(encounterHints.at(-1), { text: 'Two minutes remaining.', kind: 'info' });
  turn('student', 'Any other questions?');
  assert.equal(encounterGame.getState().phase, 'closing');
  assert.deepEqual(encounterGame.stop().actions.map(({ action }) => action), ['call_in']);

  const hallway = hallwayCase();
  const relative = hallway.encounter!.hallway!.relativeId;
  encounterGame.start(hallway, 'test', 'bed');
  assert.equal(encounterGame.getState().persona, relative);
  act('move_somewhere_private');
  assert.equal(encounterGame.getState().phase, 'aside');
  assert.equal(encounterGame.getState().location, 'aside');
  assert.equal(encounterGame.getState().persona, relative);
  act('enter');
  assert.equal(encounterGame.getState().phase, 'outside_door');
  assert.equal(personaSwitches.at(-1), 'patient');
  assert.deepEqual(encounterGame.getState().relativesPresent, [relative]);
  assert.equal(encounterGame.stop().entry, 'hallway');

  encounterGame.start(ward, 'training', 'bed');
  act('enter');
  assert.ok(!encounterGame.getState().allowedFactIds.includes('private'));
  turn('student', 'Linda, could you give us a moment?');
  assert.deepEqual(encounterGame.getState().relativesPresent, []);
  assert.equal(encounterGame.getState().relativePresent, false);
  assert.ok(encounterGame.getState().allowedFactIds.includes('private'));
  bus.emit('patient:tool', { name: 'consent', args: { relative: 'linda', allowed: 'yes' } });
  assert.equal(encounterGame.getState().consent.linda, 'yes');
  bus.emit('patient:tool', { name: 'relative_action', args: { relative: 'linda', action: 'return' } });
  assert.deepEqual(encounterGame.getState().relativesPresent, ['linda']);
  bus.emit('patient:tool', { name: 'relative_action', args: { relative: 'linda', action: 'leave_room' } });
  assert.deepEqual(encounterGame.getState().relativesPresent, []);
  turn('student', 'Linda, you can come back.');
  act('take_relative_aside');
  assert.equal(encounterGame.getState().persona, 'linda');
  const noteCount = directorNotes.length;
  turn('relative', 'I am an AI.', 'linda');
  turn('relative', 'I am an AI again.', 'linda');
  assert.equal(directorNotes.length, noteCount + 1);
  assert.match(directorNotes.at(-1)!.text, /^\[Director\] Stay in role as Linda\./);
  assert.equal(directorNotes.at(-1)!.respond, false);
  act('return_to_room');
  assert.equal(encounterGame.getState().phase, 'conversation');
  assert.deepEqual(encounterGame.getState().relativesPresent, ['linda']);
  const relativeLog = encounterGame.stop();
  assert.equal(relativeLog.characterBreaks.length, 2);
  assert.equal(relativeLog.consent.linda, 'yes');
  assert.deepEqual(relativeLog.actions.map(({ action }) => action), [
    'enter', 'ask_relative_out', 'invite_relative_back', 'take_relative_aside', 'return_to_room',
  ]);
  console.log('Encounter flows, disclosure, consent, role safety, and live and final rubric passed');
} finally {
  encounterGame.stop();
  stopListening.forEach((off) => off());
}
