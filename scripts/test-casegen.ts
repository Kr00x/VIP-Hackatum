// Letter -> case generation. Run: npx tsx scripts/test-casegen.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseGenError, generateCase, slugId } from '../server/caseGen';
import { assignGeneratedAvatar, avatars } from '../shared/avatars';
import { validateCase } from '../shared/caseValidate';
import { REALTIME_VOICES, voiceGender } from '../shared/voices';
import type { CaseFile } from '../shared/types';
import type { AskMessage } from '../server/text';
import { makePmcCase, selectPmcReport } from './data/make-pmc-case';
import { filterPmc, parseCsv, type PmcReport } from './data/pmc-filter';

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
  assert.deepEqual(c.patient.avatar, { url: '/avatars/woman30.glb', body: 'F' });
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].some(m => m.content.includes(letter)), 'the letter is in the prompt');
}

{
  const { man35, man45, grandfather, woman30, david, frank, tom } = avatars;
  const files = new Set([man35, man45, grandfather, woman30, david, frank, tom].map(avatar => avatar.url));
  for (const [age, expected] of [[34, man35], [49, man45], [67, grandfather]] as const) {
    assert.equal(assignGeneratedAvatar('M', age, files).avatar.url, expected.url);
  }
  files.delete(man35.url);
  assert.equal(assignGeneratedAvatar('M', 34, files).avatar.url, man45.url, 'existing neutral slot outranks the missing closest slot');
  files.delete(man45.url);
  files.delete(grandfather.url);
  const patient = assignGeneratedAvatar('M', 62, files).avatar;
  assert.equal(patient.url, david.url, 'patient stays neutral even when a named model matches his age');
  const used = new Map<string, number>([[patient.url, 1]]);
  assert.equal(assignGeneratedAvatar('M', 30, files, used).avatar.url, tom.url);
  assert.equal(assignGeneratedAvatar('M', 62, files, used).avatar.url, frank.url);
  used.set(frank.url, 1);
  assert.equal(assignGeneratedAvatar('M', 62, files, used).avatar.url, tom.url, 'skip an already assigned named file');
  used.set(tom.url, 1);
  const firstReuse = assignGeneratedAvatar('M', 30, files, used);
  assert.equal(firstReuse.avatar.url, david.url);
  assert.ok(firstReuse.look?.outfit && firstReuse.look.hair);
  used.set(david.url, 2);
  assert.notDeepEqual(assignGeneratedAvatar('M', 30, files, used).look, firstReuse.look);
}

{
  const [first, second] = examples[0].record.relatives;
  const scenarios = [
    { body: 'M', present: [true], urls: [avatars.tom.url] },
    { body: 'M', present: [false], urls: [avatars.tom.url] },
    { body: 'F', present: [true, true], urls: [avatars.julia.url, avatars.margaret.url] },
    { body: 'M', present: [true, true, false], urls: [avatars.tom.url, avatars.frank.url, avatars.david.url] },
    { body: 'M', present: [true, true, false, true], urls: [avatars.tom.url, avatars.frank.url, avatars.david.url, avatars.david.url] },
  ] as const;
  for (const { body, present, urls } of scenarios) {
    const relatives = present.map((isPresent, index) => ({
      ...(body === 'M' ? second : first),
      id: `visitor-${index}`,
      name: ['Alex', 'Charlie', 'Chris', 'Drew'][index],
      relation: body === 'M' ? 'son' : 'daughter',
      age: 30 + index,
      present: isPresent,
      knowsFactIds: [],
      avatar: isPresent ? { body, url: '/avatars/made-up.glb' } : undefined,
      voice: undefined,
    }));
    const candidate = {
      ...answer,
      patient: { ...answer.patient, sex: body },
      record: { ...answer.record, relatives },
    };
    const { ask, prompts } = fakeAsk([JSON.stringify(candidate)]);
    const c = await generateCase(ask, letter, examples, taken);
    validateCase(c, c.id);
    assert.equal(prompts.length, 1);
    assert.equal(c.patient.avatar.url, body === 'M' ? avatars.david.url : avatars.woman30.url);
    assert.deepEqual(c.record.relatives.map(r => r.avatar?.url), urls);
    const voices = [c.patient.voice, ...c.record.relatives.map(r => r.voice)];
    assert.equal(new Set(voices).size, voices.length);
    assert.ok(voices.every(voice => voiceGender(voice) === body));
    assert.deepEqual(await generateCase(fakeAsk([JSON.stringify(candidate)]).ask, letter, examples, taken), c);
    const [, , firstReuse, secondReuse] = c.record.relatives;
    if (firstReuse) {
      assert.ok(firstReuse.look?.outfit && firstReuse.look.hair);
      const look = firstReuse.look;
      delete firstReuse.look;
      assert.throws(() => validateCase(c, c.id), /duplicate avatar URL.*distinct RPM looks/);
      firstReuse.look = look;
    }
    if (secondReuse) {
      assert.notDeepEqual(secondReuse.look, firstReuse.look);
      secondReuse.look = { hair: firstReuse.look!.hair?.toUpperCase(), outfit: firstReuse.look!.outfit };
      assert.throws(() => validateCase(c, c.id), /duplicate avatar URL.*distinct RPM looks/);
    }
  }

  const maleVoiceCount = REALTIME_VOICES.filter(voice => voiceGender(voice) === 'M').length;
  const relatives = Array.from({ length: maleVoiceCount }, (_, index) => ({
    ...second, id: `visitor-${index}`, present: false, knowsFactIds: [],
  }));
  const { ask, prompts } = fakeAsk([JSON.stringify({
    ...answer, patient: { ...answer.patient, sex: 'M' }, record: { ...answer.record, relatives },
  })]);
  await assert.rejects(generateCase(ask, letter, examples, taken), /Not enough distinct male Realtime voices/);
  assert.equal(prompts.length, 1, 'voice exhaustion skips the model repair');
}

{
  // A slip only the model can fix (an invented cue). Trust out of range is tidied in code now (test-examiner).
  const broken = JSON.stringify({ ...answer, cues: answer.cues.map((cue, i) => i === 0 ? { ...cue, cue: 'smirks' } : cue) });
  const { ask, prompts } = fakeAsk([broken, valid]);
  const c = await generateCase(ask, letter, examples, taken);
  assert.equal(c.patient.name, 'Erika Vogel');
  assert.equal(prompts.length, 2, 'one repair attempt');
  assert.ok(prompts[1].some(m => m.content.includes('cues[0].cue')), 'repair prompt carries the validator message');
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

// Laptop run, 28 Nov 20:06: after the PMC cases arrived, claire-donnelly (a ward case with no relatives) sorted first
// and became the template; the model then wrote relatives without an id, and both letters failed twice. The template
// must show a relative, so prefer a ward case that has relatives.
{
  const { ask, prompts } = fakeAsk([valid]);
  await generateCase(ask, letter, [load('claire-donnelly'), load('stroke-son-hallway'), ...examples], taken);
  const system = prompts[0][0].content;
  assert.ok(system.includes('"entry":"knock_enter"'), 'still a knock-and-enter ward case');
  assert.ok(system.includes('"relatives":[{"id":"linda"'), 'the template shows relatives with their ids');
}

{
  const rows = [];
  for await (const row of parseCsv(['\uFEFFid,text,empty', '1,"First line, with comma', '', 'He said ""hello"".",'])) rows.push(row);
  assert.deepEqual(rows, [['id', 'text', 'empty'], ['1', 'First line, with comma\n\nHe said "hello".', '']]);
}

{
  const dir = await mkdtemp(join(tmpdir(), 'vip-pmc-'));
  const template = join(dir, `${examples[1].id}.json`);
  const output = join(dir, 'erika-vogel.json');
  const nextOutput = join(dir, 'erika-vogel-2.json');
  const jsonl = join(dir, 'neuro-stroke.jsonl');
  try {
    await writeFile(template, JSON.stringify(examples[1]));
    const stats = await filterPmc('scripts/fixtures/pmc-sample.csv', jsonl);
    assert.equal(stats.rowsRead, 5);
    assert.equal(stats.kept, 2);
    const filtered = await selectPmcReport(jsonl, { pmid: '90000001' });
    assert.match(filtered.text, /"my arm would not move".*\nThis second line/s);
    assert.equal((await selectPmcReport(jsonl, { seed: 1, query: 'transient ischemic attack' })).pmid, '90000002');
    const report: PmcReport = { ...filtered, text: `Weakness started suddenly. Her speech changed. Symptoms resolved. ${'Background '.repeat(35)}only.` };
    const factId = answer.facts[0].id;
    const { ask, prompts } = fakeAsk([valid, JSON.stringify({ 'chunk-1': [factId, 'unknown-id'], 'chunk-2': [], 'chunk-3': [] })]);
    const created = await makePmcCase(ask, report, dir, { personality: 'Reserved but dryly funny', setting: 'desk' });
    assert.equal(prompts.length, 2);
    assert.match(prompts[0][0].content, /Use setting "desk"/);
    assert.match(prompts[0][1].content, /Personality to use: Reserved but dryly funny\./);
    assert.equal(created.source?.kind, 'published_case_report');
    assert.equal(created.source?.id, 'PMID 90000001');
    assert.equal(created.source?.url, 'https://pubmed.ncbi.nlm.nih.gov/90000001/');
    assert.equal(created.source?.license, 'CC BY-NC-SA 4.0');
    assert.equal(created.source?.title, report.title);
    assert.deepEqual(created.sourceChunks?.map(chunk => chunk.factIds), [[factId], [], []]);
    assert.ok(created.sourceChunks?.every(chunk => chunk.text.length <= 320));
    assert.equal(created.sourceChunks?.[0].text, 'Weakness started suddenly. Her speech changed. Symptoms resolved.');
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), created);
    assert.throws(() => validateCase({ ...created, source: { kind: 'authored', url: 'file:///local' } }, created.id), /source\.url/);
    const chunk = created.sourceChunks![0];
    assert.throws(() => validateCase({ ...created, sourceChunks: [chunk, chunk] }, created.id), /duplicate chunk id/);
    assert.throws(() => validateCase({ ...created, sourceChunks: [{ ...chunk, text: 'x'.repeat(601) }] }, created.id), /600 characters/);
    assert.throws(() => validateCase({ ...created, sourceChunks: [{ ...chunk, factIds: ['missing'] }] }, created.id), /unknown fact id/);

    const racingAsk = fakeAsk([valid, JSON.stringify({ 'chunk-1': [], 'chunk-2': [], 'chunk-3': [] })]);
    await assert.rejects(makePmcCase(async messages => {
      if (!racingAsk.prompts.length) await writeFile(nextOutput, 'concurrent writer', { flag: 'wx' });
      return racingAsk.ask(messages);
    }, report, dir), { code: 'EEXIST' });
    assert.equal(await readFile(nextOutput, 'utf8'), 'concurrent writer');
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), created);
  } finally {
    for (const path of [template, output, nextOutput, jsonl]) {
      await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(dir);
  }
}

console.log('Case generation passed: family avatars and voices, letter validation and repair, PMC filtering, provenance and chunk tags, no overwrite.');
