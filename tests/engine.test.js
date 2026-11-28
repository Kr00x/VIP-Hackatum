import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PatientEngine, resolveCase, isGated } from '../shared/engine.js';
import { buildReport } from '../shared/report.js';
import { MockPatient } from '../shared/mock.js';
import { analyzeUtterance, phrasingBonus } from '../shared/language.js';

const caseData = JSON.parse(fs.readFileSync(new URL('../cases/seizure-first.json', import.meta.url)));

function engineWithClock(persona = 'gerd') {
  let now = 1_000_000;
  const clock = { advance: (ms) => { now += ms; } };
  const e = new PatientEngine(caseData, persona, { now: () => now });
  return { e, clock };
}

function run(e, clock, ms, step = 250) {
  for (let t = 0; t < ms; t += step) { clock.advance(step); e.tick(step); }
}

test('persona overrides merge into facts', () => {
  const g = resolveCase(caseData, 'gerd');
  const l = resolveCase(caseData, 'lena');
  assert.match(g.facts.find(f => f.id === 'alcohol').label, /beer/);
  assert.match(l.facts.find(f => f.id === 'alcohol').label, /Binge/);
  assert.equal(l.facts.find(f => f.id === 'alcohol').disclose.trust, 55);
  assert.ok(isGated(g.facts.find(f => f.id === 'withdrawal')));
  assert.ok(!isGated(l.facts.find(f => f.id === 'withdrawal')));
  assert.match(g.facts.find(f => f.id === 'witness').say, /Anke/);
  assert.match(l.facts.find(f => f.id === 'witness').say, /Mia/);
});

test('sensitive facts are not in the prompt, only via recall', () => {
  const { e } = engineWithClock('gerd');
  const prompt = e.systemPrompt();
  assert.ok(!prompt.includes('seven, eight bottles'), 'alcohol amount must not be in the prompt');
  assert.ok(prompt.includes('alcohol: how much alcohol'), 'gated topic listed');
  assert.ok(prompt.includes('bit the side of my tongue'), 'on_ask fact in prompt');
  const tools = e.realtimeTools();
  assert.deepEqual(tools.map(t => t.name), ['recall', 'perform_exam', 'set_mood', 'bad_news_received']);
  assert.ok(tools[0].parameters.properties.topic.enum.includes('alcohol'));
});

test('door vs seated: same question, different answer', () => {
  // At the door
  const a = engineWithClock('gerd');
  run(a.e, a.clock, 20000);
  const atDoor = a.e.handleToolCall('recall', { topic: 'alcohol', doctor_words: 'How much do you drink?' });
  assert.equal(atDoor.output.status, 'guarded');
  assert.ok(atDoor.effects.some(x => x.type === 'cue'));
  assert.ok(atDoor.effects.some(x => x.type === 'thought' && /come in/.test(x.text)));

  // Good behaviour: introduce, sit down, empathy
  const b = engineWithClock('gerd');
  b.e.studentSaid('Good morning Mr Becker, my name is Sam, I am one of the medical students.');
  b.e.setPosition('bedside_seated');
  run(b.e, b.clock, 60000);
  b.e.studentSaid('That must have been really frightening for you and your wife.');
  b.e.studentSaid('A lot of people drink more than they would like to admit, and I am not here to judge.');
  const seated = b.e.handleToolCall('recall', { topic: 'alcohol', doctor_words: 'Many people find this hard to talk about – how much do you usually drink in a week?' });
  assert.equal(seated.output.status, 'share', `trust was ${b.e.trust.value}`);
  assert.match(seated.output.what_you_say[0], /seven, eight bottles/);
});

test('judgemental remarks drop trust and are reported', () => {
  const { e, clock } = engineWithClock('gerd');
  e.setPosition('bedside_seated');
  const before = e.trust.value;
  e.studentSaid('Are you an alcoholic?');
  assert.ok(e.trust.value < before - 10);
  run(e, clock, 1000);
  const r = buildReport(caseData, e.toJSON());
  assert.ok(r.communication.judgemental.length === 1);
  assert.ok(r.feedback.some(f => /Judgemental/.test(f.text)));
});

test('cue picked up raises trust and is marked addressed', () => {
  const { e, clock } = engineWithClock('gerd');
  e.setPosition('bedside_standing');
  run(e, clock, 2000);
  e.handleToolCall('recall', { topic: 'incontinence', doctor_words: 'Did you wet yourself?' });
  assert.equal(e.cues.length, 1);
  clock.advance(3000);
  const t0 = e.trust.value;
  e.studentSaid('That happens to a lot of people with this, it is completely normal.');
  assert.ok(e.cues[0].addressed);
  assert.ok(e.trust.value > t0);
});

test('jargon is detected', () => {
  const a = analyzeUtterance('Were you post-ictal or was it syncope?');
  assert.deepEqual(a.jargon.map(j => j.term).sort(), ['post-ictal', 'syncope']);
  assert.ok(phrasingBonus('I am not here to judge, how much do you drink?').bonus > 0);
  assert.ok(phrasingBonus('Are you an alcoholic?').bonus < 0);
});

test('door silence makes the patient speak up once', () => {
  const { e, clock } = engineWithClock('lena');
  run(e, clock, 11000);
  const notes = e.takeNotes();
  assert.ok(notes.some(n => n.respond && /silently in the doorway/.test(n.text)));
  run(e, clock, 11000);
  assert.ok(!e.takeNotes().some(n => n.respond));
});

test('mock patient answers and gates through the engine', () => {
  const { e, clock } = engineWithClock('gerd');
  const m = new MockPatient(e);
  assert.match(m.respond('Hello, my name is Sam, I am a medical student').text, /Nice to meet you/);
  assert.match(m.respond('Did you bite your tongue?').text, /tongue/);
  const g = m.respond('How much alcohol do you drink?');
  assert.match(g.text, /usual/);
  assert.equal(g.toolCalls[0].name, 'recall');
  assert.match(m.respond('Can you smile for me?').text, /Like this/);
  assert.match(m.respond('Any fever recently?').text, /no fever/i);
  run(e, clock, 1000);
});

test('report summarises a full mock consultation', () => {
  const { e, clock } = engineWithClock('lena');
  const m = new MockPatient(e);
  const say = (s) => { e.studentSaid(s); const r = m.respond(s); e.patientSaid(r.text); clock.advance(4000); e.tick(4000); };
  say('Hi Lena, my name is Sam, I am one of the medical students. Is it okay if I ask you a few questions?');
  e.setPosition('bedside_seated');
  run(e, clock, 30000);
  say('What brings you in today?');
  say('That sounds really frightening. Did anyone see what happened?');
  say('How did you feel afterwards?');
  say('Did you bite your tongue?');
  say('How have you been sleeping?');
  say('Do you take any medication?');
  say('Any allergies?');
  say('A lot of students drink at parties, no judgement – how much did you drink at the weekend?');
  say('Did you take anything to stay awake?');
  say('What do you think caused it? Is anything worrying you?');
  e.end();
  const r = buildReport(caseData, e.toJSON());
  assert.ok(r.factsSummary.keyCovered >= 8, `covered ${r.factsSummary.keyCovered}`);
  assert.ok(r.facts.find(f => f.id === 'alcohol').status === 'shared');
  assert.ok(r.communication.introduced);
  assert.ok(r.score.total > 40);
  assert.ok(r.nonverbal.pctSeated > 50);
});
