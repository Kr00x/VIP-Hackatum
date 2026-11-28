import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CaseFile, TranscriptTurn } from '../shared/types';
import { bus } from '../web/src/bus';
import { createIdentity, createIdentityTracker } from '../web/src/game/identity';

function loadCase(id: string): CaseFile {
  return JSON.parse(readFileSync(new URL(`../cases/${id}.json`, import.meta.url), 'utf8'));
}

function conversation(caseFile: CaseFile) {
  const identity = createIdentityTracker(caseFile);
  return {
    ...identity,
    student: (text: string) => identity.observe({ speaker: 'student', text }),
    patient: (text: string) => identity.observe({ speaker: 'patient', text }),
    relative: (who: string, text: string) => identity.observe({ speaker: 'relative', who, text }),
  };
}

const frank = loadCase('stroke-truck-driver');
const hallway = loadCase('stroke-son-hallway');

{
  const encounter = conversation(frank);
  assert.deepEqual(encounter.known(), new Set());
  assert.deepEqual(encounter.patient(frank.openingLine), []);
  assert.equal(encounter.isKnown('linda'), false);
  encounter.student('And who is this?');
  assert.deepEqual(encounter.patient('That’s Linda, my wife.'), ['linda']);
  encounter.student('Are you Mr Miller?');
  assert.deepEqual(encounter.patient('Yeah, that’s me.'), ['patient']);
  assert.deepEqual(encounter.patient('I’m Frank Miller.'), []);
  assert.deepEqual(encounter.known(), new Set(['linda', 'patient']));
}

{
  const encounter = conversation(hallway);
  const tomOpening = hallway.record.relatives.find(relative => relative.id === 'tom')?.openingLine;
  assert.ok(tomOpening);
  assert.deepEqual(encounter.relative('tom', tomOpening), []);
  encounter.student('Sorry, who are you?');
  assert.deepEqual(encounter.relative('tom', 'I’m Tom, his son.'), ['tom']);
  assert.equal(encounter.isKnown('patient'), false);
}

{
  const encounter = conversation(frank);
  encounter.student('When did the weakness start?');
  assert.deepEqual(encounter.patient('Ask Linda, my wife.'), []);
  assert.deepEqual(encounter.student('Did Linda see what happened?'), []);
  assert.deepEqual(encounter.student('Linda, could you tell me what happened?'), ['linda']);
}

{
  const encounter = conversation(frank);
  encounter.student('Wer sind Sie?');
  assert.deepEqual(encounter.relative('linda', 'Ich bin Linda, seine Frau.'), ['linda']);
  const byRelation = conversation(frank);
  byRelation.student('Wer ist das?');
  assert.deepEqual(byRelation.patient('Das ist meine Ehefrau.'), ['linda']);
}

{
  const encounter = conversation(hallway);
  encounter.student('And you are?');
  encounter.relative('tom', 'Excuse me?');
  assert.deepEqual(encounter.relative('tom', 'That’s my dad.'), ['patient']);
  assert.deepEqual(encounter.relative('tom', 'My name is Tom.'), []);
}

{
  const encounter = conversation({ ...frank, record: { ...frank.record, relatives: [] } });
  encounter.student('Can you tell me your full name and date of birth?');
  assert.deepEqual(encounter.patient('Frank Miller.'), ['patient']);
}

{
  const identity = createIdentity(frank);
  const discovered: string[] = [];
  const unsubscribe = bus.on('identity:known', ({ id }) => discovered.push(id));
  const emit = (turn: Omit<TranscriptTurn, 't'>) => bus.emit('transcript', { t: 0, ...turn });
  try {
    bus.emit('encounter:phase', { phase: 'conversation', location: 'room', relativesPresent: ['linda'], waitingOutside: [] });
    emit({ speaker: 'student', text: 'Who is that?' });
    emit({ speaker: 'relative', who: 'tom', text: 'I’m Tom.' });
    assert.deepEqual(discovered, []);
    // The voice connection publishes this transcript immediately after the tool call.
    bus.emit('patient:tool', { name: 'relative_speak', args: { relative: 'linda', text: 'I’m Linda.', emotion: 'calm' } });
    assert.deepEqual(discovered, []);
    emit({ speaker: 'relative', who: 'linda', text: 'I’m Linda.' });
    emit({ speaker: 'patient', text: 'I’m Frank. She’s my wife.' });
    assert.deepEqual(discovered, ['linda', 'patient']);
    identity.dispose();
    emit({ speaker: 'student', text: 'Who is this?' });
    emit({ speaker: 'patient', text: 'That’s Tom.' });
    assert.deepEqual(discovered, ['linda', 'patient']);
  } finally {
    identity.dispose();
    unsubscribe();
  }
}

console.log('Identity tests passed.');
