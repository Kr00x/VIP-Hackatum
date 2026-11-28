// Letter -> case generation. Run: npx tsx scripts/test-casegen.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CaseGenError, generateCase, slugId } from '../server/caseGen';
import { validateCase } from '../shared/caseValidate';
import type { CaseFile } from '../shared/types';
import type { AskMessage } from '../server/text';

const load = (id: string) => JSON.parse(readFileSync(`cases/${id}.json`, 'utf8')) as CaseFile;
const examples = [load('stroke-truck-driver'), load('tia-teacher-anxious')];
const taken = new Set(['stroke-truck-driver', 'tia-teacher-anxious', 'stroke-son-hallway', 'frank-miller']);
const letter = 'Dear colleague, I am referring Mrs Erika Vogel, 61, retired nurse, with transient right hand weakness …';

// Ids are slugs, never paths, never taken.
assert.equal(slugId('Frank Miller', taken), 'frank-miller-2');
assert.equal(slugId('../../etc', new Set()), 'etc');
assert.equal(slugId('***', new Set()), 'case');

// A model answer that is a valid case for a new patient (with an avatar file that does not exist).
const answer = structuredClone(examples[1]) as CaseFile & Record<string, unknown>;
answer.patient = { ...answer.patient, name: 'Erika Vogel', avatar: { url: '/avatars/made-up.glb', body: 'F' } };
const valid = JSON.stringify(answer);

function fakeAsk(replies: string[]) {
  const prompts: AskMessage[][] = [];
  const ask = async (messages: AskMessage[]) => {
    prompts.push(messages);
    return replies[Math.min(prompts.length - 1, replies.length - 1)];
  };
  return { ask, prompts };
}

{
  const { ask, prompts } = fakeAsk([valid]);
  const c = await generateCase(ask, letter, examples, taken);
  assert.equal(c.id, 'erika-vogel');
  validateCase(c, c.id);
  assert.deepEqual(c.patient.avatar, examples[1].patient.avatar, 'avatar comes from an example of the same sex');
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].some(m => m.content.includes(letter)), 'the letter is in the prompt');
}

{
  const broken = JSON.stringify({ ...answer, trust: { start: 90 } });
  const { ask, prompts } = fakeAsk([broken, valid]);
  const c = await generateCase(ask, letter, examples, taken);
  assert.equal(c.patient.name, 'Erika Vogel');
  assert.equal(prompts.length, 2, 'one repair attempt');
  assert.ok(prompts[1].some(m => m.content.includes('trust.start')), 'repair prompt carries the validator message');
}

{
  const { ask, prompts } = fakeAsk(['not json at all']);
  await assert.rejects(generateCase(ask, letter, examples, taken), (e: unknown) => e instanceof CaseGenError && e.status === 422);
  assert.equal(prompts.length, 2, 'still only one repair attempt');
}

await assert.rejects(generateCase(fakeAsk([valid]).ask, '   ', examples, taken), (e: unknown) => e instanceof CaseGenError && e.status === 400);
await assert.rejects(generateCase(fakeAsk([valid]).ask, 'x'.repeat(8001), examples, taken), (e: unknown) => e instanceof CaseGenError && e.status === 413);

// The route passes cases sorted by file name, so the hallway case comes first. The template must still be a
// normal ward case, or every generated patient would start as a corridor encounter.
{
  const { ask, prompts } = fakeAsk([valid]);
  await generateCase(ask, letter, [load('stroke-son-hallway'), ...examples], taken);
  const system = prompts[0][0].content;
  assert.ok(system.includes('"entry":"knock_enter"'), 'template is a knock-and-enter ward case');
  assert.ok(!system.includes('"entry":"hallway"'), 'the hallway case is not used as the template');
}

console.log('Case generation passed: slug ids, valid case with example avatar, one repair, 422/400/413.');
