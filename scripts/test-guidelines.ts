import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGuidelineRetriever, loadGuidelineCorpus } from '../server/guidelines';
import { RUBRIC } from '../shared/rubric';
import { chunkGuideline } from './data/fetch-guidelines';
import { guidelineSources } from './data/guideline-sources';

const rubricTags = new Set(RUBRIC.flatMap(item => item.source.split(',')));
for (const source of guidelineSources) {
  for (const topic of source.topics) assert.ok(rubricTags.has(topic), `Unknown rubric tag: ${topic}`);
}

const spikes = guidelineSources.find(source => source.id === 'wiki-spikes')!;
const stroke = guidelineSources.find(source => source.id === 'wiki-stroke')!;
const overview = 'This is a deliberately short fixture.';
const body = Array.from({ length: 456 }, (_, index) => `word${index}`);
const extract = [overview, '== Practice ==', '=== Perception ===', body.join(' '), '== References ==',
  'Omit citation list', '=== Sources ===', 'Omit this too', '== Summary ==', 'Keep this. [42]'].join('\r\n');
const chunks = chunkGuideline(spikes, extract);
assert.deepEqual(chunks.map(chunk => chunk.section), [
  'Overview', 'Practice / Perception', 'Practice / Perception', 'Practice / Perception', 'Summary',
]);
assert.equal(chunks[0].text, overview);
assert.equal(chunks[4].text, 'Keep this.');
assert.equal(new Set(chunks.map(chunk => chunk.id)).size, chunks.length);
const windows = chunks.slice(1, 4).map(chunk => chunk.text.split(' '));
for (const words of windows) assert.ok(words.length >= 120 && words.length <= 220);
assert.deepEqual(windows[0].slice(-30), windows[1].slice(0, 30));
assert.deepEqual(windows[1].slice(-30), windows[2].slice(0, 30));
assert.deepEqual([...windows[0], ...windows[1].slice(30), ...windows[2].slice(30)], body);

const [spikesPassage] = chunkGuideline(spikes, '== Bad news ==\nFor breaking bad news, explore perception before asking about invitation.');
const [strokePassage] = chunkGuideline(stroke, '== Early recognition ==\nFAST: check face, arm and speech. Record the onset time.');
let loads = 0;
const loadFixture = async () => {
  loads++;
  return { passages: [strokePassage, spikesPassage], sources: [stroke, spikes] };
};
const retrieve = createGuidelineRetriever(loadFixture, () => undefined);
assert.equal(loads, 0);
assert.deepEqual(await retrieve('breaking bad news perception invitation', 1), [spikesPassage]);
assert.deepEqual(await retrieve('FAST face arm speech time', 1), [strokePassage]);
assert.deepEqual(await retrieve('FAST face arm speech time and perception', 1, { topics: ['spikes'] }), [spikesPassage]);
assert.deepEqual(await retrieve('FAST face arm speech time', 4, { topics: ['spikes'] }), []);
assert.deepEqual(await retrieve('perception', 4, { topics: ['not-covered'] }), []);
assert.deepEqual(await retrieve('xylophone'), []);
assert.equal(loads, 1);

const absent = pathToFileURL(join(tmpdir(), `vip-guidelines-missing-${randomUUID()}`) + sep);
const missing = createGuidelineRetriever(() => loadGuidelineCorpus(absent), () => undefined);
assert.deepEqual(await missing('FAST'), []);
console.log('Guideline chunking and offline retrieval passed');
