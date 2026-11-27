import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { CaseFile, NonverbalSignal } from '../shared/types';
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
