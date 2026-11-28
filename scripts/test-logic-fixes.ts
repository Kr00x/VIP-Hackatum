// Regression tests for four logic errors found on 28 Nov 2026 (empathy, safety net, critical facts, synonyms).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verbalActions } from '../web/src/game/trust';
import { evaluateRubric } from '../shared/rubricDetect';
import { probeFacts } from '../shared/disclosure';
import { isEmpathic } from '../shared/empathy';
import type { CaseFile, SessionLog, TranscriptTurn } from '../shared/types';

function load(path: string): CaseFile {
  const c: CaseFile = JSON.parse(readFileSync(path, 'utf8'));
  return { ...c, record: { ...c.record, relatives: c.record.relatives.map(relative =>
    ({ ...relative, id: relative.id ?? relative.name.toLowerCase().split(' ')[0] })) } };
}

function log(c: CaseFile, transcript: TranscriptTurn[], tools: SessionLog['tools'] = []): SessionLog {
  return {
    caseId: c.id, entry: 'knock_enter', setting: c.setting, mode: 'test', startedAt: 1000, endedAt: 60_000,
    transcript, tools, actions: [],
    phases: [
      { t: 1000, phase: 'conversation', location: 'room', relativesPresent: [] },
      { t: 59_000, phase: 'closing', location: 'room', relativesPresent: [] },
      { t: 60_000, phase: 'ended', location: 'room', relativesPresent: [] },
    ],
    consent: {}, rubric: [], signals: [], trust: [], recordOpenMs: 0, screenStaringMs: 0, characterBreaks: [],
  };
}
const said = (t: number, text: string): TranscriptTurn => ({ t, text, speaker: 'student' });

// 1. Empathy: dismissive sentences must not earn the empathy bonus.
assert.equal(verbalActions('You must be exaggerating.').includes('empathy'), false, 'exaggerating is not empathy');
assert.equal(verbalActions('Calm down, it is nothing.').includes('empathy'), false, 'calm down is not empathy');
assert.equal(verbalActions('That must be terrifying for you.').includes('empathy'), true, 'real empathy still counts');
assert.equal(verbalActions('I understand this is a lot to take in.').includes('empathy'), true);
assert.equal(isEmpathic("I'm sorry, but you're overreacting."), false);
assert.equal(isEmpathic('I can see this is frightening.'), true);

// 2. Safety net: negation and common phrasings.
const tia = load('cases/tia-teacher-anxious.json');
const safety = (text: string) => evaluateRubric(tia, log(tia, [said(30_000, text)])).find(row => row.id === 'safety_net');
assert.equal(safety('If the symptoms return, call an ambulance.')?.met, true, 'call an ambulance');
assert.notEqual(safety('If the symptoms return, do not call an ambulance.')?.met, true, 'do not call an ambulance');
assert.notEqual(safety("If it comes back, you don't need to call an ambulance.")?.met, true, "don't need to call");
assert.equal(safety('If you get the same symptoms again, phone 112 immediately.')?.met, true, 'phone 112');
assert.equal(safety('Should the weakness come back, ring 999 straight away.')?.met, true, 'ring 999');

// 3. Critical facts: full credit only when every critical fact was revealed.
const ward = load('cases/stroke-truck-driver.json');
const critical = ward.facts.filter(fact => fact.critical).map(fact => fact.id);
assert(critical.length >= 3, 'case has critical facts');
const reveal = (ids: string[]): SessionLog['tools'] => ids.map((factId, i) =>
  ({ t: 10_000 + i * 1000, call: { name: 'reveal_fact', args: { factId } } }) as SessionLog['tools'][number]);
const crit = (ids: string[]) => evaluateRubric(ward, log(ward, [said(5000, 'Hello')], reveal(ids))).find(row => row.id === 'critical_facts');
assert.notEqual(crit(critical.slice(0, critical.length - 2))?.met, true, 'two critical facts missing is not full credit');
assert.equal(crit(critical)?.met, true, 'all critical facts');

// 4. Synonyms: "medicine" asks about the same thing as "medication".
assert(probeFacts(ward, 'Do you take any medicine?').includes('stopped_blood_thinner'), 'medicine');
assert(probeFacts(ward, 'Are you on any medications?').includes('stopped_blood_thinner'), 'medications');

console.log('test-logic-fixes: all passed');
